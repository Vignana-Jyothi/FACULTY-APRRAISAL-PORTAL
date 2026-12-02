import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { RoleType } from '@prisma/client';
import app from '../app';
import { createFixture, type Fixture, type FixtureUser } from './helpers/fixtures';

// Per-proof reviewer assignment: the HoD assigns individual proofs to reviewers;
// a reviewer sees/verifies only their assigned proofs; a proof goes to one
// reviewer (no overlap); the HoD sees all; per-type offline backup. Owns its
// fixtures.

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const JRNL = '/uploads/file/pa-journal.pdf';
const PAT = '/uploads/file/pa-patent.pdf';

let ready = false;
let fixture: Fixture | null = null;
let hod: FixtureUser;
let r1: FixtureUser;
let r2: FixtureUser;
let owner: FixtureUser;
let subId = '';

const ref = (url: string) => ({ submissionId: subId, url });
const assign = (reviewerId: string, urls: string[]) =>
  request(app).post('/api/proof-assignments').set(bearer(hod.token)).send({ reviewerId, proofs: urls.map(ref) });

beforeAll(async () => {
  try {
    fixture = await createFixture('PA');
    hod = await fixture.addUser({ name: 'HOD', roles: [RoleType.HOD] });
    r1 = await fixture.addUser({ name: 'R1', roles: [RoleType.REVIEWER, RoleType.FACULTY] });
    r2 = await fixture.addUser({ name: 'R2', roles: [RoleType.REVIEWER, RoleType.FACULTY] });
    owner = await fixture.addUser({ name: 'FAC', roles: [RoleType.FACULTY] });
    subId = await fixture.createSubmission(owner);

    await request(app).put(`/api/appraisals/${subId}`).set(bearer(owner.token)).send({
      categories: {
        cat2Journals: [{ title: 'J1', journalName: 'IEEE', authors: 'FAC', authorPosition: '1st', indexed: 'SCOPUS', proofFile: JRNL }],
        cat2Patents: [{ title: 'P1', country: 'India', inventors: 'FAC', status: 'FILED', proofFile: PAT }],
      },
    });
    await request(app).get(`/api/appraisals/${subId}/proofs`).set(bearer(hod.token)); // reconcile

    ready = !!hod.token && !!r1.token && !!r2.token && !!subId;
  } catch (e) {
    console.error('PA setup failed', e);
    ready = false;
  }
});

afterAll(async () => { await fixture?.destroy(); });

describe('per-proof reviewer assignment', () => {
  it('board lists both proofs, typed and unassigned', async () => {
    expect(ready).toBe(true);
    if (!ready) return;
    const res = await request(app).get('/api/proof-assignments').set(bearer(hod.token));
    expect(res.status).toBe(200);
    const mine = res.body.proofs.filter((p: any) => p.submissionId === subId);
    expect(mine.length).toBe(2);
    const pat = mine.find((p: any) => p.url === PAT);
    expect(pat.type).toBe('PATENT');
    expect(pat.assignedReviewerId).toBeNull();
  });

  it('assigns the patent to R1', async () => {
    if (!ready) return;
    const res = await assign(r1.id, [PAT]);
    expect(res.status).toBe(201);
    expect(res.body.assigned).toBe(1);
  });

  it('shows R1 only their assigned (patent) proof', async () => {
    if (!ready) return;
    const res = await request(app).get(`/api/appraisals/${subId}/proofs`).set(bearer(r1.token));
    expect(res.status).toBe(200);
    expect(res.body.proofs.length).toBe(1);
    expect(res.body.proofs[0].url).toBe(PAT);
  });

  it('forbids R1 from verifying an unassigned (journal) proof', async () => {
    if (!ready) return;
    const res = await request(app).post(`/api/appraisals/${subId}/proofs/verify`)
      .set(bearer(r1.token)).send({ url: JRNL, status: 'VERIFIED' });
    expect(res.status).toBe(403);
  });

  it('lets R1 verify their assigned (patent) proof', async () => {
    if (!ready) return;
    const res = await request(app).post(`/api/appraisals/${subId}/proofs/verify`)
      .set(bearer(r1.token)).send({ url: PAT, status: 'VERIFIED' });
    expect(res.status).toBe(200);
  });

  it('refuses to assign the same proof to a second reviewer (no overlap)', async () => {
    if (!ready) return;
    const res = await assign(r2.id, [PAT]);
    expect(res.status).toBe(409);
    expect(res.body.conflicts?.length).toBe(1);
  });

  it('gives R1 a worklist of their assigned proofs', async () => {
    if (!ready) return;
    const res = await request(app).get('/api/proof-assignments/mine').set(bearer(r1.token));
    expect(res.status).toBe(200);
    expect(res.body.proofs.length).toBe(1);
    expect(res.body.proofs[0].url).toBe(PAT);
  });

  it('HoD sees every proof regardless of assignment', async () => {
    if (!ready) return;
    const res = await request(app).get(`/api/appraisals/${subId}/proofs`).set(bearer(hod.token));
    expect(res.body.proofs.length).toBe(2);
  });

  it('streams a PATENT backup zip to the HoD', async () => {
    if (!ready) return;
    const res = await request(app).get('/api/proof-assignments/backup?type=PATENT').set(bearer(hod.token)).buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('zip');
  });

  it('streams a PATENT backup to R1 (holds a patent) but refuses R2 (holds none)', async () => {
    if (!ready) return;
    const ok = await request(app).get('/api/proof-assignments/backup?type=PATENT').set(bearer(r1.token)).buffer(true);
    expect(ok.status).toBe(200);
    const no = await request(app).get('/api/proof-assignments/backup?type=PATENT').set(bearer(r2.token));
    expect(no.status).toBe(403);
  });

  it('unassigns the patent, freeing it for another reviewer', async () => {
    if (!ready) return;
    const un = await request(app).post('/api/proof-assignments/unassign').set(bearer(hod.token)).send({ proofs: [ref(PAT)] });
    expect(un.status).toBe(200);
    expect(un.body.unassigned).toBe(1);
    const re = await assign(r2.id, [PAT]);
    expect(re.status).toBe(201);
  });

  it('HoD analytics shows both publications and patents', async () => {
    if (!ready) return;
    // Verify the journal so it counts as a published output; the patent was
    // already verified earlier.
    await request(app).post(`/api/appraisals/${subId}/proofs/verify`).set(bearer(hod.token)).send({ url: JRNL, status: 'VERIFIED' });
    const res = await request(app).get('/api/reports/analytics').set(bearer(hod.token));
    expect(res.status).toBe(200);
    expect(res.body.totals.publications).toBeGreaterThanOrEqual(1);
    expect(res.body.totals.patents).toBeGreaterThanOrEqual(1);
    expect(res.body.typeScope).toBeNull();
  });

  it('a patent-only reviewer sees patents analytics but no publications', async () => {
    if (!ready) return;
    // R2 holds the patent (assigned above); analytics is narrowed to PATENT.
    const res = await request(app).get('/api/reports/analytics').set(bearer(r2.token));
    expect(res.status).toBe(200);
    expect(res.body.totals.patents).toBeGreaterThanOrEqual(1);
    expect(res.body.totals.publications).toBe(0);
    expect(res.body.typeScope).toEqual(['PATENT']);
  });
});
