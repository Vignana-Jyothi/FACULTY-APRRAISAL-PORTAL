import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import app from '../app';
import prisma from '../utils/prismaClient';
import { PROOF_DIR } from '../utils/uploadPaths';
import { createFixture, type Fixture, type FixtureUser } from './helpers/fixtures';

// "Remove" on a proof calls DELETE /uploads/proof before the form is saved. If
// the person then left without saving, the saved appraisal still pointed at a
// file that was gone (2026-12, five "file missing" proofs on gamma). The route
// must keep a file any saved record still uses, and still clean up an upload
// that nothing references.
//
// Owns its department, faculty and event; uploads tiny PDFs and removes them.

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const PDF = Buffer.from('%PDF-1.4 proof-delete test document');

let ready = false;
let fixture: Fixture | null = null;
let faculty: FixtureUser;
const eventIds: string[] = [];
const uploaded: string[] = [];

async function upload(): Promise<string> {
  const res = await request(app)
    .post('/api/uploads/proof')
    .set(bearer(faculty.token))
    .attach('file', PDF, { filename: 'proof.pdf', contentType: 'application/pdf' });
  expect(res.status).toBe(201);
  uploaded.push(res.body.url);
  return res.body.url as string;
}

const del = (url: string) =>
  request(app).delete('/api/uploads/proof').set(bearer(faculty.token)).send({ url });

async function exists(url: string) {
  const filename = path.basename(url);
  const row = await prisma.uploadedFile.findUnique({ where: { filename } });
  return { row: !!row, disk: fs.existsSync(path.join(PROOF_DIR, filename)) };
}

beforeAll(async () => {
  try {
    fixture = await createFixture('PDL');
    faculty = await fixture.addUser({ name: 'FAC' });
    ready = !!faculty.token;
  } catch { ready = false; }
});

afterAll(async () => {
  if (eventIds.length) await prisma.deptEvent.deleteMany({ where: { id: { in: eventIds } } });
  for (const url of uploaded) {
    const filename = path.basename(url);
    await fs.promises.unlink(path.join(PROOF_DIR, filename)).catch(() => {});
    await prisma.uploadedFile.deleteMany({ where: { filename } });
  }
  await fixture?.destroy();
});

describe('deleting a proof file', () => {
  it('has a working fixture (guards against a vacuous pass)', () => {
    expect(ready).toBe(true);
  });

  it('deletes an upload that nothing saved points at', async () => {
    const url = await upload();
    expect(await exists(url)).toEqual({ row: true, disk: true });

    expect((await del(url)).status).toBe(200);
    expect(await exists(url)).toEqual({ row: false, disk: false });
  });

  it('keeps a file a saved draft still uses, and deletes it once the draft drops it', async () => {
    const url = await upload();
    const subId = await fixture!.createSubmission(faculty, {
      status: 'DRAFT',
      cat2Books: { create: [{
        title: 'Kept proof', authors: faculty.employeeCode, publisher: 'P', isbn: '1',
        isEdited: false, scope: 'INTERNATIONAL', proofFile: url,
      }] },
    });

    // Remove clicked, form not saved: the draft still points at the file.
    const res = await del(url);
    expect(res.status).toBe(409);
    expect(await exists(url)).toEqual({ row: true, disk: true });

    // Saved without the proof: now it may go.
    await prisma.cat2Book.updateMany({ where: { submissionId: subId }, data: { proofFile: null } });
    expect((await del(url)).status).toBe(200);
    expect(await exists(url)).toEqual({ row: false, disk: false });
  });

  it('keeps a file a proof verification row still uses', async () => {
    const url = await upload();
    const subId = await fixture!.createSubmission(faculty, { status: 'SUBMITTED' });
    await prisma.proofVerification.create({
      data: { submissionId: subId, section: '2.3 Books', item: 'x', field: 'Proof', url },
    });

    expect((await del(url)).status).toBe(409);
    expect(await exists(url)).toEqual({ row: true, disk: true });
  });

  it('keeps a file a department event still uses (single field, photo list, day-wise report)', async () => {
    const base = { departmentId: fixture!.deptId, createdById: faculty.id, eventName: 'PDL event', type: 'FDP' as const };

    const poster = await upload();
    const photo = await upload();
    const dayPhoto = await upload();
    for (const data of [
      { ...base, posterUrl: poster },
      { ...base, photoUrls: [photo] },
      { ...base, dayWiseReports: [{ day: 1, photoUrls: [dayPhoto] }] },
    ]) {
      eventIds.push((await prisma.deptEvent.create({ data })).id);
    }

    for (const url of [poster, photo, dayPhoto]) {
      expect((await del(url)).status).toBe(409);
      expect(await exists(url)).toEqual({ row: true, disk: true });
    }
  });
});
