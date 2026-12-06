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
import { typeForSectionLabel, isProofType, sectionLabelsForTypes, PROOF_GROUPS, isProofGroupId, sectionsForGroups, TYPE_LABELS } from '../utils/proofTypes';
import { PROOF_DIR } from '../utils/uploadPaths';

// HoD-driven, per-SECTION reviewer assignment (owner, 2026-12-02).
//
// The HoD ticks generic proof sections ("2.1-A Journals", "2.4 Patents / IPR"…)
// and assigns them to a reviewer: every faculty's proof in that section — now and
// later, department-wide for the year — goes to that reviewer. A section may be
// held by MORE THAN ONE reviewer (owner, 2026-12-06 — when the workload is heavy
// the HoD can add helpers; the shared proof-verification value means any of them
// can verify/override). Assigning adds a reviewer; unassigning with a reviewerId
// removes just that one, without a reviewerId clears the whole group. Unassigned
// sections stay with the HoD. Enforced in verificationController.reviewerProofScope.

function hodDepartments(req: Request): string[] {
  return deptIdsFor({ roles: req.user!.roles }, [RoleType.HOD]);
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

async function resolveYear(academicYearId?: string) {
  return academicYearId
    ? prisma.academicYear.findUnique({ where: { id: academicYearId } })
    : prisma.academicYear.findFirst({ where: { submissionOpen: true }, orderBy: { startDate: 'desc' } });
}

// GET /proof-assignments?academicYearId= — the HoD's board: the five assignable
// proof groups (Publications, Patents, Projects, Consultancy, Faculty
// Participation) with each group's proof/faculty counts and current assignee,
// plus the department reviewer roster. Every other proof section is HoD-only and
// never appears here.
export async function getAssignmentBoard(req: Request, res: Response) {
  const deptIds = hodDepartments(req);
  if (!deptIds.length) return res.status(400).json({ error: 'You are not a HoD of any department' });
  const academicYearId = typeof req.query.academicYearId === 'string' ? req.query.academicYearId : undefined;

  const { year, subs } = await latestDeptSubmissions(deptIds, academicYearId);
  if (!year) return res.status(404).json({ error: 'Academic year not found' });

  const [assignments, reviewerRoles] = await Promise.all([
    prisma.proofSectionAssignment.findMany({
      where: { departmentId: { in: deptIds }, academicYearId: year.id },
      select: { section: true, reviewerId: true },
    }),
    prisma.userRole.findMany({
      where: { role: RoleType.REVIEWER, isActive: true, departmentId: { in: deptIds } },
      select: { user: { select: { id: true, name: true, employeeCode: true } } },
    }),
  ]);
  const reviewers = reviewerRoles.map((r) => r.user);
  const names = await prisma.user.findMany({
    where: { id: { in: [...new Set(assignments.map((a) => a.reviewerId))] } },
    select: { id: true, name: true, employeeCode: true },
  });
  const infoById = new Map(names.map((u) => [u.id, u]));
  // A section may now have several reviewers.
  const reviewersBySection = new Map<string, Set<string>>();
  for (const a of assignments) {
    const set = reviewersBySection.get(a.section) ?? new Set<string>();
    set.add(a.reviewerId);
    reviewersBySection.set(a.section, set);
  }

  const proofCount = new Map<string, number>();
  const facultySets = new Map<string, Set<string>>();
  const seen = new Set<string>();
  for (const sub of subs) {
    for (const p of enumerateProofs(sub)) {
      const key = `${sub.id}::${p.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      proofCount.set(p.section, (proofCount.get(p.section) ?? 0) + 1);
      const f = facultySets.get(p.section) ?? new Set<string>();
      f.add(sub.userId);
      facultySets.set(p.section, f);
    }
  }

  // Fold the per-section counts and assignees up into the five groups. A
  // reviewer is "on the group" only when they hold EVERY member section of it
  // (assign/unassign always write all member sections, so this is all-or-none);
  // a reviewer who holds only some sections (a legacy split row) is surfaced via
  // `partial` and still listed, so the HoD can see and tidy it.
  const groups = PROOF_GROUPS.map((g) => {
    const facs = new Set<string>();
    let proofs = 0;
    let fullReviewers: string[] | null = null; // reviewers holding every section
    const anyReviewers = new Set<string>();     // reviewers holding any section
    for (const section of g.sections) {
      proofs += proofCount.get(section) ?? 0;
      for (const f of facultySets.get(section) ?? []) facs.add(f);
      const set = reviewersBySection.get(section) ?? new Set<string>();
      for (const rid of set) anyReviewers.add(rid);
      fullReviewers = fullReviewers === null ? [...set] : fullReviewers.filter((id) => set.has(id));
    }
    const full = fullReviewers ?? [];
    const toInfo = (id: string) => infoById.get(id) ?? { id, name: 'Unknown reviewer', employeeCode: '' };
    return {
      group: g.group,
      label: g.label,
      detail: g.detail,
      type: g.type,
      proofCount: proofs,
      facultyCount: facs.size,
      reviewers: full.map(toInfo),
      partial: anyReviewers.size > full.length,
    };
  });
  return res.json({ year, reviewers, groups });
}

const assignSchema = z.object({
  reviewerId: z.string().min(1),
  groups: z.array(z.string().min(1)).min(1),
  academicYearId: z.string().optional(),
});

// POST /proof-assignments { reviewerId, groups, academicYearId? } — give whole
// proof groups to one reviewer. The group ids expand, server-side, to the member
// sections, so only the five assignable groups can ever reach a reviewer. Upsert:
// first assignment and reassignment alike.
export async function assignProofs(req: Request, res: Response) {
  const { reviewerId, groups, academicYearId } = assignSchema.parse(req.body);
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

  const uniqueGroups = [...new Set(groups)];
  if (uniqueGroups.some((g) => !isProofGroupId(g))) return res.status(400).json({ error: 'Unknown proof group' });
  const sections = sectionsForGroups(uniqueGroups);
  if (!sections.length) return res.status(400).json({ error: 'No sections for those groups' });

  const year = await resolveYear(academicYearId);
  if (!year) return res.status(404).json({ error: 'Academic year not found' });

  await prisma.$transaction(async (tx) => {
    for (const departmentId of deptIds) {
      for (const section of sections) {
        // Additive: this reviewer joins the section; any others already on it stay.
        await tx.proofSectionAssignment.upsert({
          where: { departmentId_academicYearId_section_reviewerId: { departmentId, academicYearId: year.id, section, reviewerId } },
          create: { departmentId, academicYearId: year.id, section, reviewerId, assignedBy: req.user!.id },
          update: { assignedBy: req.user!.id },
        });
      }
    }
    await tx.auditLog.create({
      data: {
        userId: req.user!.id, action: 'PROOF_SECTIONS_ASSIGNED', entityType: 'User', entityId: reviewerId,
        metadata: { reviewerId, groups: uniqueGroups, sections, count: sections.length },
      },
    });
  });

  return res.status(201).json({ assigned: sections.length, groups: uniqueGroups.length });
}

const unassignSchema = z.object({
  groups: z.array(z.string().min(1)).min(1),
  reviewerId: z.string().min(1).optional(),
  academicYearId: z.string().optional(),
});

// POST /proof-assignments/unassign { groups, reviewerId? } — with a reviewerId,
// remove just that reviewer from the groups; without one, clear the groups of
// every reviewer (return them to the HoD-only pool).
export async function unassignProofs(req: Request, res: Response) {
  const { groups, reviewerId, academicYearId } = unassignSchema.parse(req.body);
  const deptIds = hodDepartments(req);
  if (!deptIds.length) return res.status(400).json({ error: 'You are not a HoD of any department' });
  const year = await resolveYear(academicYearId);
  if (!year) return res.status(404).json({ error: 'Academic year not found' });

  const uniqueGroups = [...new Set(groups)].filter(isProofGroupId);
  const sections = sectionsForGroups(uniqueGroups);
  if (!sections.length) return res.status(400).json({ error: 'Unknown proof group' });

  const result = await prisma.proofSectionAssignment.deleteMany({
    where: {
      departmentId: { in: deptIds },
      academicYearId: year.id,
      section: { in: sections },
      ...(reviewerId ? { reviewerId } : {}),
    },
  });
  await prisma.auditLog.create({
    data: {
      userId: req.user!.id, action: 'PROOF_SECTIONS_UNASSIGNED', entityType: 'User', entityId: reviewerId ?? req.user!.id,
      metadata: { groups: uniqueGroups, sections, reviewerId: reviewerId ?? null, count: result.count },
    },
  });
  return res.json({ unassigned: result.count });
}

// GET /proof-assignments/mine?academicYearId= — a reviewer's own worklist: the
// proofs in the sections assigned to them this year.
export async function myAssignedProofs(req: Request, res: Response) {
  const user = req.user!;
  const academicYearId = typeof req.query.academicYearId === 'string' ? req.query.academicYearId : undefined;
  const year = await resolveYear(academicYearId);
  if (!year) return res.status(404).json({ error: 'Academic year not found' });
  const yearOut = { id: year.id, label: year.label };

  const assigned = await prisma.proofSectionAssignment.findMany({
    where: { reviewerId: user.id, academicYearId: year.id },
    select: { section: true, departmentId: true },
  });
  if (!assigned.length) return res.json({ year: yearOut, proofs: [] });
  const held = new Set(assigned.map((a) => `${a.departmentId}::${a.section}`));

  const { subs } = await latestDeptSubmissions([...new Set(assigned.map((a) => a.departmentId))], year.id);
  const verifications = await prisma.proofVerification.findMany({
    where: { submissionId: { in: subs.map((s) => s.id) } },
    select: { submissionId: true, url: true, status: true },
  });
  const statusBy = new Map(verifications.map((v) => [`${v.submissionId}::${v.url}`, v.status]));

  const proofs: any[] = [];
  const seen = new Set<string>();
  for (const sub of subs) {
    const u = (sub as any).user;
    for (const p of enumerateProofs(sub)) {
      if (!held.has(`${u.departmentId}::${p.section}`)) continue;
      const key = `${sub.id}::${p.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      proofs.push({
        submissionId: sub.id, url: p.url, section: p.section, item: p.item,
        status: statusBy.get(key) ?? 'PENDING',
        type: typeForSectionLabel(p.section),
        faculty: { id: u.id, name: u.name, employeeCode: u.employeeCode },
        submissionNumber: sub.submissionNumber,
      });
    }
  }
  proofs.sort((x, y) => x.faculty.name.localeCompare(y.faculty.name));
  return res.json({ year: yearOut, proofs });
}

// GET /proof-assignments/backup?type=PATENT&academicYearId= — an offline backup
// bundle for ONE proof type: a ZIP holding an index workbook plus every
// uploaded proof file of that type. A HoD gets the whole department's proofs of
// the type; a reviewer gets only the proofs of that type in their assigned sections.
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
  const [verifications, mySections] = await Promise.all([
    prisma.proofVerification.findMany({ where: { submissionId: { in: subIds } }, select: { submissionId: true, url: true, status: true } }),
    prisma.proofSectionAssignment.findMany({ where: { reviewerId: user.id, academicYearId: year.id }, select: { section: true } }),
  ]);
  const statusBy = new Map(verifications.map((v) => [`${v.submissionId}::${v.url}`, v.status]));
  const reviewerSections = new Set(mySections.map((a) => a.section));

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
      // A reviewer only backs up proofs in the sections assigned to them.
      if (!isHodHere && !reviewerSections.has(p.section)) continue;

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
