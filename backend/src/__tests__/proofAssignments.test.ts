import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { RoleType } from '@prisma/client';
import app from '../app';
import { createFixture, type Fixture, type FixtureUser } from './helpers/fixtures';

// Group-level reviewer assignment: the HoD assigns whole proof GROUPS to
// reviewers; a reviewer sees/verifies only proofs in their groups' sections; a
// group has one reviewer (assigning again reassigns); the HoD sees all; per-type
// offline backup. Owns its fixtures.

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const JRNL = '/uploads/file/pa-journal.pdf';
const PAT = '/uploads/file/pa-patent.pdf';
const S_JRNL = '2.1-A Journals';
const S_PAT = '2.4 Patents / IPR';
const G_PUB = 'PUBLICATIONS';
const G_PAT = 'PATENTS';

let ready = false;
let fixture: Fixture | null = null;
let hod: FixtureUser;
let r1: FixtureUser;
let r2: FixtureUser;
let owner: FixtureUser;
let subId = '';

const assign = (reviewerId: string, groups: string[]) =>
  request(app).post('/api/proof-assignments').set(bearer(hod.token)).send({ reviewerId, groups });
const board = async () => (await request(app).get('/api/proof-assignments').set(bearer(hod.token))).body;
const groupRow = (b: any, g: string) => b.groups.find((x: any) => x.group === g);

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

describe('group-level reviewer assignment', () => {
  it('board lists the five groups, unassigned, with counts', async () => {
    expect(ready).toBe(true);
    if (!ready) return;
    const res = await request(app).get('/api/proof-assignments').set(bearer(hod.token));
    expect(res.status).toBe(200);
    expect(res.body.groups).toHaveLength(5);
    const pub = groupRow(res.body, G_PUB);
    const pat = groupRow(res.body, G_PAT);
    expect(pub.reviewers).toEqual([]);
    expect(pat.reviewers).toEqual([]);
    expect(pub.proofCount).toBeGreaterThanOrEqual(1); // the journal falls under Publications
    expect(pat.proofCount).toBeGreaterThanOrEqual(1);
    expect(pat.type).toBe('PATENT');
    // The HoD-only sections (e.g. Research Guidance) are never offered as groups.
    expect(res.body.groups.map((g: any) => g.group).sort())
      .toEqual(['CONSULTANCY', 'PARTICIPATION', 'PATENTS', 'PROJECTS', 'PUBLICATIONS']);
  });

  it('assigns the patents group to R1', async () => {
    if (!ready) return;
    const res = await assign(r1.id, [G_PAT]);
    expect(res.status).toBe(201);
    expect(res.body.assigned).toBe(1); // Patents expands to one section
    expect(res.body.groups).toBe(1);
  });

  it('shows R1 only the patent proof', async () => {
    if (!ready) return;
    const res = await request(app).get(`/api/appraisals/${subId}/proofs`).set(bearer(r1.token));
    expect(res.status).toBe(200);
    expect(res.body.proofs.length).toBe(1);
    expect(res.body.proofs[0].section).toBe(S_PAT);
  });

  it('forbids R1 from verifying a journal proof (Publications, unassigned)', async () => {
    if (!ready) return;
    const res = await request(app).post(`/api/appraisals/${subId}/proofs/verify`)
      .set(bearer(r1.token)).send({ url: JRNL, status: 'VERIFIED' });
    expect(res.status).toBe(403);
  });

  it('lets R1 verify the patent proof', async () => {
    if (!ready) return;
    const res = await request(app).post(`/api/appraisals/${subId}/proofs/verify`)
      .set(bearer(r1.token)).send({ url: PAT, status: 'VERIFIED' });
    expect(res.status).toBe(200);
  });

  it('board now shows the patents group held by R1', async () => {
    if (!ready) return;
    const b = await board();
    expect(groupRow(b, G_PAT).reviewers.map((r: any) => r.id)).toContain(r1.id);
    const unassigned = b.groups.filter((g: any) => g.reviewers.length === 0).map((g: any) => g.group);
    expect(unassigned).not.toContain(G_PAT);
    expect(unassigned).toContain(G_PUB);
  });

  it('gives R1 a worklist of their section proofs', async () => {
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

  it('streams a PATENT backup zip to the HoD and R1 but refuses R2', async () => {
    if (!ready) return;
    const h = await request(app).get('/api/proof-assignments/backup?type=PATENT').set(bearer(hod.token)).buffer(true);
    expect(h.status).toBe(200);
    expect(h.headers['content-type']).toContain('zip');
    const ok = await request(app).get('/api/proof-assignments/backup?type=PATENT').set(bearer(r1.token)).buffer(true);
    expect(ok.status).toBe(200);
    const no = await request(app).get('/api/proof-assignments/backup?type=PATENT').set(bearer(r2.token));
    expect(no.status).toBe(403);
  });

  it('adds a second reviewer (R2) to the patents group — both hold it', async () => {
    if (!ready) return;
    // Assigning is additive now: R2 joins the group, R1 stays on (heavy-workload
    // helpers share the one verification value).
    const re = await assign(r2.id, [G_PAT]);
    expect(re.status).toBe(201);
    const ids = groupRow(await board(), G_PAT).reviewers.map((r: any) => r.id);
    expect(ids).toContain(r1.id);
    expect(ids).toContain(r2.id);
    const r2view = await request(app).get(`/api/appraisals/${subId}/proofs`).set(bearer(r2.token));
    expect(r2view.body.proofs.map((p: any) => p.section)).toContain(S_PAT);
    const r1view = await request(app).get(`/api/appraisals/${subId}/proofs`).set(bearer(r1.token));
    expect(r1view.body.proofs.map((p: any) => p.section)).toContain(S_PAT);
  });

  it('removes just R1 from the patents group, leaving R2', async () => {
    if (!ready) return;
    const un = await request(app).post('/api/proof-assignments/unassign')
      .set(bearer(hod.token)).send({ groups: [G_PAT], reviewerId: r1.id });
    expect(un.status).toBe(200);
    const ids = groupRow(await board(), G_PAT).reviewers.map((r: any) => r.id);
    expect(ids).not.toContain(r1.id);
    expect(ids).toContain(r2.id);
    // R1 no longer holds the section, so can no longer verify its proofs.
    const r1verify = await request(app).post(`/api/appraisals/${subId}/proofs/verify`)
      .set(bearer(r1.token)).send({ url: PAT, status: 'VERIFIED' });
    expect(r1verify.status).toBe(403);
  });

  it('unassigns the group entirely, returning it to the pool', async () => {
    if (!ready) return;
    const un = await request(app).post('/api/proof-assignments/unassign').set(bearer(hod.token)).send({ groups: [G_PAT] });
    expect(un.status).toBe(200);
    expect(un.body.unassigned).toBeGreaterThanOrEqual(1);
    expect(groupRow(await board(), G_PAT).reviewers).toEqual([]);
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
    const a = await assign(r2.id, [G_PAT]);
    expect(a.status).toBe(201);
    const res = await request(app).get('/api/reports/analytics').set(bearer(r2.token));
    expect(res.status).toBe(200);
    expect(res.body.totals.patents).toBeGreaterThanOrEqual(1);
    expect(res.body.totals.publications).toBe(0);
    expect(res.body.typeScope).toEqual(['PATENT']);
  });
});
