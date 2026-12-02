import { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import archiver from 'archiver';
import * as XLSX from 'xlsx';
import { RoleType } from '@prisma/client';
import prisma from '../utils/prismaClient';
import { deptIdsFor } from '../utils/roles';
import { enumerateProofs, PROOF_INCLUDE } from '../services/proofService';
import { typeForSectionLabel, isProofType, sectionLabelsForTypes, TYPE_LABELS } from '../utils/proofTypes';
import { PROOF_DIR } from '../utils/uploadPaths';

// HoD-driven, per-proof reviewer assignment (owner, 2026-12-02).
//
// The HoD opens a board of every proof in their department for a year, picks
// proofs (one by one, or in bulk by type on the client) and assigns each to one
// reviewer. A proof goes to at most one reviewer — a second assignment is
// refused (409). Unassigned proofs stay with the HoD. The reviewer then sees
// and verifies only their assigned proofs (enforced in verificationController).
//
// Access is per proof; utils/proofTypes only groups proofs into named types for
// the bulk button, the split warning and analytics/backup scope.

// A proof is identified exactly as ProofVerification/ProofAssignment key it.
const proofRef = z.object({ submissionId: z.string().min(1), url: z.string().min(1) });

function hodDepartments(req: Request): string[] {
  return deptIdsFor({ roles: req.user!.roles }, [RoleType.HOD]);
}

// http(s) link that is not one of our uploaded files — the file lives elsewhere
// (e.g. Google Drive), so a backup can only carry the link, not the bytes.
function isExternalLink(url: string): boolean {
  return /^https?:\/\//i.test(url) && !url.includes('/uploads/');
}

// The latest submission per faculty in these departments for the given (or the
// open) academic year, loaded with every proof-bearing relation.
async function latestDeptSubmissions(deptIds: string[], academicYearId?: string) {
  const year = academicYearId
    ? await prisma.academicYear.findUnique({ where: { id: academicYearId } })
    : await prisma.academicYear.findFirst({ where: { submissionOpen: true }, orderBy: { startDate: 'desc' } });
  if (!year) return { year: null, subs: [] as any[] };

  const submissions = await prisma.appraisalSubmission.findMany({
    where: { academicYearId: year.id, user: { departmentId: { in: deptIds } } },
    include: {
      ...PROOF_INCLUDE,
      user: { select: { id: true, name: true, employeeCode: true, departmentId: true } },
    },
    orderBy: { submissionNumber: 'desc' },
  });
  const latest = new Map<string, (typeof submissions)[number]>();
  for (const s of submissions) if (!latest.has(s.userId)) latest.set(s.userId, s);
  return { year: { id: year.id, label: year.label }, subs: [...latest.values()] };
}

// GET /proof-assignments?academicYearId= — the HoD's assignment board: every
// proof in the department for the year, each with its type, verification status
// and current assignee, plus the dept reviewer roster and a split-type warning.
export async function getAssignmentBoard(req: Request, res: Response) {
  const deptIds = hodDepartments(req);
  if (!deptIds.length) return res.status(400).json({ error: 'You are not a HoD of any department' });
  const academicYearId = typeof req.query.academicYearId === 'string' ? req.query.academicYearId : undefined;

  const { year, subs } = await latestDeptSubmissions(deptIds, academicYearId);
  if (!year) return res.status(404).json({ error: 'Academic year not found' });

  const subIds = subs.map((s) => s.id);
  const [verifications, assignments, reviewerRoles] = await Promise.all([
    prisma.proofVerification.findMany({
      where: { submissionId: { in: subIds } },
      select: { submissionId: true, url: true, status: true },
    }),
    prisma.proofAssignment.findMany({
      where: { submissionId: { in: subIds } },
      select: { submissionId: true, url: true, reviewerId: true },
    }),
    prisma.userRole.findMany({
      where: { role: RoleType.REVIEWER, isActive: true, departmentId: { in: deptIds } },
      select: { userId: true, user: { select: { id: true, name: true, employeeCode: true } } },
    }),
  ]);
  const statusBy = new Map(verifications.map((v) => [`${v.submissionId}::${v.url}`, v.status]));
  const assignedTo = new Map(assignments.map((a) => [`${a.submissionId}::${a.url}`, a.reviewerId]));
  const reviewers = reviewerRoles.map((r) => r.user);
  const reviewerName = new Map(reviewers.map((r) => [r.id, r.name]));

  // One row per (submission, url) — dedupe a file used by two fields.
  type Row = {
    submissionId: string; url: string; section: string; item: string; field: string;
    type: string | null; isLink: boolean; status: string;
    faculty: { id: string; name: string; employeeCode: string };
    assignedReviewerId: string | null; assignedReviewerName: string | null;
  };
  const rows: Row[] = [];
  const seen = new Set<string>();
  // type -> set of reviewerIds it is assigned to (for the split warning).
  const typeReviewers = new Map<string, Set<string>>();

  for (const sub of subs) {
    const u = (sub as any).user;
    for (const p of enumerateProofs(sub)) {
      const key = `${sub.id}::${p.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const type = typeForSectionLabel(p.section);
      const assignee = assignedTo.get(key) ?? null;
      rows.push({
        submissionId: sub.id, url: p.url, section: p.section, item: p.item, field: p.field,
        type, isLink: isExternalLink(p.url), status: statusBy.get(key) ?? 'PENDING',
        faculty: { id: u.id, name: u.name, employeeCode: u.employeeCode },
        assignedReviewerId: assignee, assignedReviewerName: assignee ? reviewerName.get(assignee) ?? null : null,
      });
      if (type && assignee) {
        const s = typeReviewers.get(type) ?? new Set<string>();
        s.add(assignee);
        typeReviewers.set(type, s);
      }
    }
  }

  // A type split across more than one reviewer — a guideline breach the HoD is
  // warned about (not blocked): assign a whole type to one reviewer.
  const splitTypes = [...typeReviewers.entries()]
    .filter(([, revs]) => revs.size > 1)
    .map(([type, revs]) => ({
      type,
      reviewers: [...revs].map((id) => ({ id, name: reviewerName.get(id) ?? '' })),
    }));

  rows.sort((a, b) => a.faculty.name.localeCompare(b.faculty.name) || a.section.localeCompare(b.section));
  return res.json({ year, reviewers, proofs: rows, splitTypes });
}

const assignSchema = z.object({ reviewerId: z.string().min(1), proofs: z.array(proofRef).min(1) });

// POST /proof-assignments { reviewerId, proofs:[{submissionId,url}] } — assign a
// batch of proofs to one reviewer. Overlap is refused: any proof already held by
// a DIFFERENT reviewer aborts the whole batch with 409 and the conflict list.
export async function assignProofs(req: Request, res: Response) {
  const { reviewerId, proofs } = assignSchema.parse(req.body);
  const deptIds = hodDepartments(req);
  if (!deptIds.length) return res.status(400).json({ error: 'You are not a HoD of any department' });

  // Reviewer must be an active reviewer in the HoD's department.
  const reviewer = await prisma.user.findUnique({ where: { id: reviewerId }, select: { id: true, name: true, departmentId: true } });
  if (!reviewer || !reviewer.departmentId || !deptIds.includes(reviewer.departmentId)) {
    return res.status(403).json({ error: 'Pick a reviewer in your own department' });
  }
  const isReviewer = await prisma.userRole.findFirst({
    where: { userId: reviewerId, role: RoleType.REVIEWER, departmentId: reviewer.departmentId, isActive: true },
  });
  if (!isReviewer) return res.status(400).json({ error: 'That person is not a reviewer in your department' });

  // Every referenced submission must be in the HoD's department, and every url
  // must be a real proof on it — never assign a made-up or cross-dept proof.
  const subIds = [...new Set(proofs.map((p) => p.submissionId))];
  const subs = await prisma.appraisalSubmission.findMany({
    where: { id: { in: subIds }, user: { departmentId: { in: deptIds } } },
    include: { ...PROOF_INCLUDE, user: { select: { departmentId: true } } },
  });
  const subById = new Map(subs.map((s) => [s.id, s]));
  const validUrls = new Map<string, Set<string>>();
  for (const s of subs) validUrls.set(s.id, new Set(enumerateProofs(s).map((p) => p.url)));

  for (const p of proofs) {
    if (!subById.has(p.submissionId)) return res.status(404).json({ error: 'A selected proof is not in your department' });
    if (!validUrls.get(p.submissionId)!.has(p.url)) {
      return res.status(404).json({ error: 'A selected proof no longer exists on its appraisal' });
    }
  }

  // Overlap check against proofs already assigned to someone else.
  const existing = await prisma.proofAssignment.findMany({
    where: { OR: proofs.map((p) => ({ submissionId: p.submissionId, url: p.url })) },
    select: { submissionId: true, url: true, reviewerId: true },
  });
  const conflicts = existing.filter((e) => e.reviewerId !== reviewerId);
  if (conflicts.length) {
    return res.status(409).json({
      error: 'Some proofs are already assigned to another reviewer. Unassign them first — a proof can go to only one reviewer.',
      conflicts: conflicts.map((c) => ({ submissionId: c.submissionId, url: c.url })),
    });
  }

  // Idempotent create: skip proofs already held by THIS reviewer.
  const mine = new Set(existing.filter((e) => e.reviewerId === reviewerId).map((e) => `${e.submissionId}::${e.url}`));
  const toCreate = proofs.filter((p) => !mine.has(`${p.submissionId}::${p.url}`));

  await prisma.$transaction(async (tx) => {
    if (toCreate.length) {
      await tx.proofAssignment.createMany({
        data: toCreate.map((p) => ({ submissionId: p.submissionId, url: p.url, reviewerId, assignedBy: req.user!.id })),
      });
    }
    await tx.auditLog.create({
      data: {
        userId: req.user!.id, action: 'PROOFS_ASSIGNED', entityType: 'User', entityId: reviewerId,
        metadata: { count: toCreate.length, reviewerId },
      },
    });
  });

  return res.status(201).json({ assigned: toCreate.length, alreadyMine: proofs.length - toCreate.length });
}

const unassignSchema = z.object({ proofs: z.array(proofRef).min(1) });

// POST /proof-assignments/unassign { proofs } — remove assignments, returning
// those proofs to the HoD (and freeing them for another reviewer). Scoped to
// the HoD's department.
export async function unassignProofs(req: Request, res: Response) {
  const { proofs } = unassignSchema.parse(req.body);
  const deptIds = hodDepartments(req);
  if (!deptIds.length) return res.status(400).json({ error: 'You are not a HoD of any department' });

  // Only proofs on submissions in the HoD's department may be touched.
  const subIds = [...new Set(proofs.map((p) => p.submissionId))];
  const owned = await prisma.appraisalSubmission.findMany({
    where: { id: { in: subIds }, user: { departmentId: { in: deptIds } } },
    select: { id: true },
  });
  const ownedIds = new Set(owned.map((s) => s.id));
  const removable = proofs.filter((p) => ownedIds.has(p.submissionId));
  if (!removable.length) return res.status(404).json({ error: 'None of those proofs are in your department' });

  const result = await prisma.proofAssignment.deleteMany({
    where: { OR: removable.map((p) => ({ submissionId: p.submissionId, url: p.url })) },
  });
  await prisma.auditLog.create({
    data: {
      userId: req.user!.id, action: 'PROOFS_UNASSIGNED', entityType: 'User', entityId: req.user!.id,
      metadata: { count: result.count },
    },
  });
  return res.json({ unassigned: result.count });
}

// GET /proof-assignments/mine?academicYearId= — a reviewer's own worklist: the
// proofs assigned to them this year, with faculty, section/item and status.
export async function myAssignedProofs(req: Request, res: Response) {
  const user = req.user!;
  const academicYearId = typeof req.query.academicYearId === 'string' ? req.query.academicYearId : undefined;
  const year = academicYearId
    ? await prisma.academicYear.findUnique({ where: { id: academicYearId } })
    : await prisma.academicYear.findFirst({ where: { submissionOpen: true }, orderBy: { startDate: 'desc' } });
  if (!year) return res.status(404).json({ error: 'Academic year not found' });

  const assignments = await prisma.proofAssignment.findMany({
    where: { reviewerId: user.id, submission: { academicYearId: year.id } },
    select: {
      submissionId: true, url: true,
      submission: { select: { submissionNumber: true, user: { select: { id: true, name: true, employeeCode: true } } } },
    },
  });
  if (!assignments.length) return res.json({ year: { id: year.id, label: year.label }, proofs: [] });

  const subIds = [...new Set(assignments.map((a) => a.submissionId))];
  const verifications = await prisma.proofVerification.findMany({
    where: { submissionId: { in: subIds } },
    select: { submissionId: true, url: true, status: true, section: true, item: true },
  });
  const vByKey = new Map(verifications.map((v) => [`${v.submissionId}::${v.url}`, v]));

  const proofs = assignments.map((a) => {
    const v = vByKey.get(`${a.submissionId}::${a.url}`);
    const u = a.submission.user;
    return {
      submissionId: a.submissionId, url: a.url,
      section: v?.section ?? '', item: v?.item ?? '', status: v?.status ?? 'PENDING',
      type: v ? typeForSectionLabel(v.section) : null,
      faculty: { id: u.id, name: u.name, employeeCode: u.employeeCode },
      submissionNumber: a.submission.submissionNumber,
    };
  }).sort((x, y) => x.faculty.name.localeCompare(y.faculty.name));

  return res.json({ year: { id: year.id, label: year.label }, proofs });
}

// GET /proof-assignments/backup?type=PATENT&academicYearId= — an offline backup
// bundle for ONE proof type: a ZIP holding an index workbook plus every
// uploaded proof file of that type. A HoD gets the whole department's proofs of
// the type; a reviewer gets only the proofs of that type assigned to them.
// Uploaded proofs are packed under proofs/<filename> and the workbook's Proof
// column names the packed file; external-link proofs are not files, so their
// link is written into the Proof column instead.
export async function downloadBackup(req: Request, res: Response) {
  const user = req.user!;
  const typeRaw = req.query.type;
  if (!isProofType(typeRaw)) return res.status(400).json({ error: 'Unknown proof type' });
  const type = typeRaw;

  const deptIds = deptIdsFor({ roles: user.roles }, [RoleType.HOD, RoleType.REVIEWER]);
  if (!deptIds.length) return res.status(403).json({ error: 'You have no department to back up' });
  const isHodHere = user.roles.some((r) => r.role === RoleType.HOD && r.departmentId != null && deptIds.includes(r.departmentId));

  const academicYearId = typeof req.query.academicYearId === 'string' ? req.query.academicYearId : undefined;
  const { year, subs } = await latestDeptSubmissions(deptIds, academicYearId);
  if (!year) return res.status(404).json({ error: 'Academic year not found' });

  const typeLabels = sectionLabelsForTypes([type]);
  const subIds = subs.map((s) => s.id);
  const [verifications, myAssign] = await Promise.all([
    prisma.proofVerification.findMany({ where: { submissionId: { in: subIds } }, select: { submissionId: true, url: true, status: true } }),
    prisma.proofAssignment.findMany({ where: { submissionId: { in: subIds }, reviewerId: user.id }, select: { submissionId: true, url: true } }),
  ]);
  const statusBy = new Map(verifications.map((v) => [`${v.submissionId}::${v.url}`, v.status]));
  const mine = new Set(myAssign.map((a) => `${a.submissionId}::${a.url}`));

  // Build the index rows + the set of uploaded files to pack.
  const header = ['Faculty', 'Employee Code', 'Section', 'Item', 'Field', 'Status', 'Proof'];
  const rows: (string | number)[][] = [];
  const files: { filename: string }[] = [];
  const seenFile = new Set<string>();
  const seenProof = new Set<string>();

  for (const sub of subs) {
    const u = (sub as any).user;
    for (const p of enumerateProofs(sub)) {
      if (!typeLabels.has(p.section)) continue;
      const key = `${sub.id}::${p.url}`;
      if (seenProof.has(key)) continue;
      seenProof.add(key);
      // A reviewer only backs up proofs assigned to them.
      if (!isHodHere && !mine.has(key)) continue;

      const isLink = /^https?:\/\//i.test(p.url) && !p.url.includes('/uploads/');
      let proofCell: string;
      if (isLink) {
        proofCell = p.url;
      } else {
        const filename = path.basename(p.url);
        const onDisk = fs.existsSync(path.join(PROOF_DIR, filename));
        proofCell = onDisk ? `proofs/${filename} (in zip)` : `${filename} (file missing)`;
        if (onDisk && !seenFile.has(filename)) { seenFile.add(filename); files.push({ filename }); }
      }
      rows.push([u.name, u.employeeCode, p.section, p.item, p.field, statusBy.get(key) ?? 'PENDING', proofCell]);
    }
  }

  // A reviewer with no proofs of this type has nothing to back up.
  if (!isHodHere && rows.length === 0) {
    return res.status(403).json({ error: 'You have no assigned proofs of this type to back up' });
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  // Excel forbids : \ / ? * [ ] in a sheet name.
  const sheetName = TYPE_LABELS[type].replace(/[:\\/?*[\]]/g, '-').slice(0, 28);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  const indexBuf: Buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  const safeType = type.toLowerCase();
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${safeType}-backup-${stamp}.zip"`);

  const archive = archiver('zip', { zlib: { level: 9 } });
  archive.on('error', (err) => {
    console.error('[backup] archive error:', err);
    if (!res.headersSent) res.status(500).json({ error: 'Backup failed' });
    else res.destroy(err);
  });
  archive.pipe(res);
  archive.append(indexBuf, { name: `${safeType}-data.xlsx` });
  for (const f of files) {
    archive.file(path.join(PROOF_DIR, f.filename), { name: `proofs/${f.filename}` });
  }
  await archive.finalize();
}
