import { Request, Response } from 'express';
import path from 'path';
import { z } from 'zod';
import { RoleType, SubmissionStatus } from '@prisma/client';
import prisma from '../utils/prismaClient';
import { canViewUserResource } from '../utils/access';
import { DEPT_REVIEW, SEES_ALL, deptIdsFor, hasAnyRole } from '../utils/roles';
import { syncProofVerifications, enumerateProofs, PROOF_INCLUDE, PROOF_SOURCES } from '../services/proofService';
import { enqueueEmail } from '../services/emailService';
import { holdClearedKey, redlistEpisodeKey } from '../services/emailKeys';

// The proof SECTIONS this actor may touch on a submission, or null = unrestricted.
// The HoD, principal and dean are never scoped — the HoD is supreme and sees
// every proof in the department. A department REVIEWER is scoped to the SECTIONS
// assigned to them (ProofSectionAssignment), so a reviewer with no assigned
// section sees none of the proofs. The faculty owner
// is handled by the caller's own view gate (canViewUserResource) — this helper
// only narrows a reviewer, never the owner. Callers run the role/dept gate
// first; this narrows within it, never widens.
async function reviewerProofScope(
  user: NonNullable<Request['user']>,
  ownerDept: string | null,
  academicYearId: string,
): Promise<Set<string> | null> {
  if (hasAnyRole(user, SEES_ALL) || hasAnyRole(user, [RoleType.DEAN])) return null;
  const isHodHere = user.roles.some(
    (r) => r.role === RoleType.HOD && r.departmentId != null && r.departmentId === ownerDept,
  );
  if (isHodHere) return null;
  const isReviewerHere = user.roles.some(
    (r) => r.role === RoleType.REVIEWER && r.departmentId != null && r.departmentId === ownerDept,
  );
  if (!isReviewerHere) return null; // not a dept reviewer: the role gate already ruled
  const rows = await prisma.proofSectionAssignment.findMany({
    where: { reviewerId: user.id, departmentId: ownerDept ?? undefined, academicYearId },
    select: { section: true },
  });
  return new Set(rows.map((r) => r.section)); // set of assigned SECTION labels
}

// How long a faculty has to replace a rejected proof before the daily job
// voids the marks for that source and lets the appraisal move on. Calendar
// days, from the first rejection on the submission.
export const PROOF_CORRECTION_DAYS = 14;

export function proofDeadlineFrom(heldAt: Date): Date {
  const d = new Date(heldAt);
  d.setDate(d.getDate() + PROOF_CORRECTION_DAYS);
  return d;
}

// Who may CHANGE a proof's approve/reject status: the principal, or the HoD or
// incharge (REVIEWER) of the faculty's department — never the owner.
// The admin held this from 2026-09-11 until the 2026-09-18 role rework moved
// appraisal content off the maintenance account.
function canVerifyProof(user: NonNullable<Request['user']>, ownerId: string, ownerDept: string | null): boolean {
  if (user.id === ownerId) return false;
  if (hasAnyRole(user, SEES_ALL) || hasAnyRole(user, [RoleType.DEAN])) return true;
  return user.roles.some(
    (r) => (r.role === RoleType.HOD || r.role === RoleType.REVIEWER) && r.departmentId != null && r.departmentId === ownerDept
  );
}

// Proofs are checked on the draft during the year and through the review, up
// to the decision (owner decision 2026-09-19 — the draft carries across the
// year). A DRAFT is still the faculty's to edit, so rejecting a proof there
// only marks the proof and asks the faculty to replace it: no HOLD, no red
// list, no correction deadline. Those apply once the appraisal is submitted.
// A decided appraisal (APPROVED / REJECTED / WITHDRAWN) is reopened first
// rather than changed from here.
export const PROOF_REVIEW_STATUSES: SubmissionStatus[] = [
  SubmissionStatus.SUBMITTED,
  SubmissionStatus.UNDER_REVIEW,
  SubmissionStatus.HOLD,
  SubmissionStatus.FINAL_REVIEW,
];
export const PROOF_CHECK_STATUSES: SubmissionStatus[] = [SubmissionStatus.DRAFT, ...PROOF_REVIEW_STATUSES];

// Who may manage the red-list / clear a hold: the HoD or incharge of the
// faculty's own department, or the principal institute-wide.
function canManage(user: NonNullable<Request['user']>, ownerId: string, ownerDept: string | null): boolean {
  if (user.id === ownerId) return false;
  if (hasAnyRole(user, SEES_ALL)) return true;
  return user.roles.some(
    (r) => (r.role === RoleType.HOD || r.role === RoleType.REVIEWER) && r.departmentId != null && r.departmentId === ownerDept
  );
}

function summarize(rows: { status: string }[]) {
  const verified = rows.filter((r) => r.status === 'VERIFIED').length;
  const rejected = rows.filter((r) => r.status === 'REJECTED').length;
  const pending = rows.filter((r) => r.status === 'PENDING').length;
  const needsMore = rows.filter((r) => r.status === 'NEEDS_MORE').length;
  // A NEEDS_MORE proof is not verified, so it keeps allVerified false (approval
  // stays blocked) — but it never red-lists, unlike a rejection.
  return { total: rows.length, verified, rejected, pending, needsMore, allVerified: rows.length > 0 ? verified === rows.length : true };
}

// GET /appraisals/:id/proofs — section-mapped proof list + verification state.
export async function listProofs(req: Request, res: Response) {
  const sub = await prisma.appraisalSubmission.findUnique({
    where: { id: req.params.id },
    include: {
      user: { select: { id: true, name: true, employeeCode: true, departmentId: true, department: { select: { name: true, code: true } } } },
      academicYear: { select: { label: true } },
    },
  });
  if (!sub) return res.status(404).json({ error: 'Not found' });
  if (!canViewUserResource(req.user!, sub.userId, sub.user.departmentId)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const rows = await syncProofVerifications(sub.id);
  // A reviewer sees only the proofs assigned to them on this submission; the
  // HoD, principal, dean and the faculty owner see every proof.
  const scope = await reviewerProofScope(req.user!, sub.user.departmentId, sub.academicYearId);
  const visible = scope ? rows.filter((r) => scope.has(r.section)) : rows;
  return res.json({
    submission: {
      id: sub.id,
      status: sub.status,
      redListed: sub.redListed,
      holdReason: sub.holdReason,
      heldAt: sub.heldAt,
      proofDeadlineAt: sub.proofDeadlineAt,
      voidedSources: sub.voidedSources,
      submissionNumber: sub.submissionNumber,
      year: sub.academicYear.label,
      faculty: { id: sub.user.id, name: sub.user.name, employeeCode: sub.user.employeeCode, department: sub.user.department },
    },
    proofs: visible,
    summary: summarize(visible),
  });
}

const verifySchema = z.object({
  url: z.string().min(1),
  // NEEDS_MORE = the proof is acceptable but incomplete; the reviewer/HoD asks
  // the faculty to add the rest. It is soft (no red-list, no hold) and carries a
  // required message to the faculty, held in `comment`.
  status: z.enum(['VERIFIED', 'REJECTED', 'NEEDS_MORE']),
  comment: z.string().optional(),
}).refine((d) => d.status !== 'NEEDS_MORE' || (d.comment != null && d.comment.trim().length > 0), {
  message: 'A message telling the faculty what more is needed is required',
  path: ['comment'],
});

// POST /appraisals/:id/proofs/verify — mark one proof verified/rejected.
// On a submitted appraisal, reject puts it on HOLD and red-lists the faculty.
// On a DRAFT, reject marks the proof and emails the faculty — nothing else.
export async function verifyProof(req: Request, res: Response) {
  const sub = await prisma.appraisalSubmission.findUnique({
    where: { id: req.params.id },
    include: {
      user: { select: { id: true, name: true, employeeCode: true, departmentId: true } },
      academicYear: { select: { label: true } },
    },
  });
  if (!sub) return res.status(404).json({ error: 'Not found' });
  if (!canVerifyProof(req.user!, sub.userId, sub.user.departmentId)) {
    return res.status(403).json({ error: 'Only the HoD or incharge can verify uploads' });
  }
  if (!PROOF_CHECK_STATUSES.includes(sub.status)) {
    return res.status(400).json({
      error: `Proofs are checked on the draft and until the appraisal is decided — this one is ${sub.status}`,
    });
  }
  const isDraft = sub.status === SubmissionStatus.DRAFT;

  const { url, status, comment } = verifySchema.parse(req.body);

  // Sync so the target proof row exists and reflects the current form.
  await syncProofVerifications(sub.id);
  const pv = await prisma.proofVerification.findUnique({
    where: { submissionId_url: { submissionId: sub.id, url } },
  });
  if (!pv) return res.status(404).json({ error: 'Proof not found on this submission' });

  // A reviewer may act only on proofs assigned to them. The HoD / principal /
  // dean pass through (unrestricted).
  const reviewScope = await reviewerProofScope(req.user!, sub.user.departmentId, sub.academicYearId);
  if (reviewScope && !reviewScope.has(pv.section)) {
    return res.status(403).json({ error: 'This proof is not assigned to you' });
  }

  // Whether the faculty was already in a red-list episode before this action,
  // and the episode's stamp — kept stable across every rejection in the episode
  // so the notice mail and the deadline clock fire/start once (2026-10-12).
  const wasRedListed = sub.redListed;
  const now = new Date();
  const episodeHeldAt = sub.heldAt ?? now;
  const deadline = sub.proofDeadlineAt ?? proofDeadlineFrom(now);

  await prisma.$transaction(async (tx) => {
    await tx.proofVerification.update({
      where: { id: pv.id },
      data: { status, verifiedById: req.user!.id, verifiedAt: now, comment: comment ?? null },
    });
    if (status === 'REJECTED') {
      // Red-list the faculty on every rejection, draft or not, so it shows on
      // their red list and dashboard. A draft stays editable (DRAFT) so they can
      // replace the proof; a submitted appraisal goes on HOLD as before.
      await tx.appraisalSubmission.update({
        where: { id: sub.id },
        data: {
          redListed: true,
          heldAt: episodeHeldAt,
          holdReason: `Rejected proof — ${pv.section}: ${pv.item}${comment ? ` (${comment})` : ''}`,
          proofDeadlineAt: deadline,
          ...(isDraft ? {} : { status: SubmissionStatus.HOLD }),
        },
      });
    }
    await tx.auditLog.create({
      data: {
        userId: req.user!.id,
        action: `PROOF_${status}`,
        entityType: 'ProofVerification',
        entityId: pv.id,
        metadata: { submissionId: sub.id, url, onDraft: isDraft },
      },
    });
  });

  // Auto-clear the red list once the last rejected proof is verified — no
  // separate clear-hold step needed on a draft.
  let cleared = false;
  if (status === 'VERIFIED' && wasRedListed) {
    const stillRejected = await prisma.proofVerification.count({ where: { submissionId: sub.id, status: 'REJECTED' } });
    if (stillRejected === 0) {
      cleared = true;
      await prisma.appraisalSubmission.update({
        where: { id: sub.id },
        data: {
          redListed: false, heldAt: null, holdReason: null, proofDeadlineAt: null,
          ...(isDraft ? {} : { status: SubmissionStatus.UNDER_REVIEW }),
        },
      });
      await prisma.auditLog.create({
        data: { userId: req.user!.id, action: 'HOLD_CLEARED', entityType: 'AppraisalSubmission', entityId: sub.id },
      });
    }
  }

  try {
    if (status === 'REJECTED' && !wasRedListed) {
      // First rejection of this episode: ONE notice to the faculty pointing at
      // their red list (not one mail per proof), and one notice to the dept HoD.
      await enqueueEmail({
        toUserId: sub.userId,
        template: 'proofs_rejected_redlist',
        payload: { name: sub.user.name, year: sub.academicYear.label, submissionId: sub.id, deadline: deadline.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) },
        dedupeKey: redlistEpisodeKey(sub.id, episodeHeldAt),
      });
      const hods = await prisma.userRole.findMany({
        where: { role: 'HOD', isActive: true, departmentId: sub.user.departmentId ?? undefined },
        select: { userId: true },
      });
      for (const h of hods) {
        if (h.userId === req.user!.id) continue; // the rejecter needs no self-notice
        const hod = await prisma.user.findUnique({ where: { id: h.userId }, select: { name: true } });
        await enqueueEmail({
          toUserId: h.userId,
          template: 'proof_rejected_hod',
          payload: {
            name: hod?.name ?? 'HoD', facultyName: sub.user.name, employeeCode: sub.user.employeeCode,
            year: sub.academicYear.label, submissionNumber: sub.submissionNumber, submissionId: sub.id,
            section: pv.section, item: pv.item, field: pv.field, comment: comment ?? '',
          },
          dedupeKey: redlistEpisodeKey(sub.id, episodeHeldAt, h.userId),
        });
      }
    } else if (cleared) {
      await enqueueEmail({
        toUserId: sub.userId,
        template: 'hold_cleared',
        payload: { name: sub.user.name, year: sub.academicYear.label, submissionNumber: sub.submissionNumber, submissionId: sub.id },
        dedupeKey: holdClearedKey(sub.id, episodeHeldAt),
      });
    }
  } catch (e) {
    console.error('[email] enqueue proof verify notice failed:', e);
  }

  return res.json({ message: `Proof ${status.toLowerCase()}` });
}

// Prisma model behind each proof source (PROOF_SOURCES keys are relation names).
const SOURCE_MODEL: Record<string, string> = {
  cat1EContent: 'cat1EContent', cat1ICT: 'cat1ICT',
  cat2Journals: 'cat2Journal', cat2Conferences: 'cat2Conference', cat2ConfBookChapters: 'cat2ConfBookChapter',
  cat2BookChapters: 'cat2BookChapter', cat2Books: 'cat2Book', cat2Patents: 'cat2Patent', cat2Projects: 'cat2Project',
  cat2Consultancy: 'cat2Consultancy', cat2Guidance: 'cat2Guidance', cat2ResearchGroups: 'cat2ResearchGroup',
  cat2Linkages: 'cat2Linkage', cat2IndustryLinkages: 'cat2IndustryLinkage', cat2Startups: 'cat2Startup',
  cat3AdvQual: 'cat3AdvQual', cat3Organised: 'cat3OrganisedProgram', cat3ConferencesAttended: 'cat3ConferenceAttended',
  cat3ResourcePerson: 'cat3ResourcePerson', cat3Editorial: 'cat3Editorial', cat3IntlTravel: 'cat3IntlTravel',
  cat3Training: 'cat3Training', cat4AdminResp: 'cat4AdminResp', cat4StudentAct: 'cat4StudentActivity',
  cat5Memberships: 'cat5Membership', cat5Awards: 'cat5Award', cat5Differentiators: 'cat5Differentiator',
  cat5Internships: 'cat5Internship',
};

const replaceSchema = z.object({
  url: z.string().min(1),
  newUrl: z.string().trim().min(1),
});

// POST /appraisals/:id/proofs/replace — the faculty swaps a REJECTED proof for
// a corrected file or link, while the appraisal is on HOLD and before the
// correction deadline. Only the proof URL on the row changes; the new proof is
// PENDING for the HoD / incharge. Once no rejected proof is left the appraisal
// goes back to the review queue. The red-list flag stays for the HoD to clear.
// A proof still rejected at the deadline loses its source's marks
// (cron/proofDeadline) — the rule the owner set on 2026-09-11.
export async function replaceProof(req: Request, res: Response) {
  const sub = await prisma.appraisalSubmission.findUnique({ where: { id: req.params.id } });
  if (!sub) return res.status(404).json({ error: 'Not found' });
  if (sub.userId !== req.user!.id) {
    return res.status(403).json({ error: 'Only the faculty who filed this appraisal can replace its proofs' });
  }
  if (sub.status !== SubmissionStatus.HOLD) {
    return res.status(400).json({ error: 'Proofs can only be replaced while the appraisal is on hold for a rejected proof' });
  }
  if (sub.proofDeadlineAt && sub.proofDeadlineAt.getTime() <= Date.now()) {
    return res.status(400).json({ error: 'The correction deadline has passed — the marks for the rejected proof are cut' });
  }

  const { url, newUrl } = replaceSchema.parse(req.body);
  if (newUrl.includes('/uploads/')) {
    // Only a file this faculty actually uploaded.
    const record = await prisma.uploadedFile.findUnique({ where: { filename: path.basename(newUrl) } });
    if (!record || record.uploaderId !== req.user!.id) {
      return res.status(400).json({ error: 'Upload the corrected file first, then replace' });
    }
  } else if (!/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(newUrl)) {
    return res.status(400).json({ error: 'Enter a valid link (https://…) or upload a file' });
  }

  await syncProofVerifications(sub.id);
  const pv = await prisma.proofVerification.findUnique({
    where: { submissionId_url: { submissionId: sub.id, url } },
  });
  if (!pv || pv.status !== 'REJECTED') {
    return res.status(400).json({ error: 'Only a rejected proof can be replaced' });
  }
  const taken = await prisma.proofVerification.findUnique({
    where: { submissionId_url: { submissionId: sub.id, url: newUrl } },
  });
  if (taken) return res.status(400).json({ error: 'That proof is already attached to this appraisal' });

  const src = PROOF_SOURCES.find((s) => s.section === pv.section);
  const model = src ? SOURCE_MODEL[src.key] : undefined;
  if (!src || !model) return res.status(400).json({ error: 'Unknown proof section' });

  let remaining = 0;
  try {
    remaining = await prisma.$transaction(async (tx) => {
      let swapped = 0;
      for (const [field] of src.fields) {
        const r = await (tx as any)[model].updateMany({
          where: { submissionId: sub.id, [field]: url },
          data: { [field]: newUrl },
        });
        swapped += r.count;
      }
      if (!swapped) throw new Error('PROOF_ROW_NOT_FOUND');

      await tx.proofVerification.update({
        where: { id: pv.id },
        data: { url: newUrl, status: 'PENDING', verifiedById: null, verifiedAt: null, comment: null },
      });
      const left = await tx.proofVerification.count({ where: { submissionId: sub.id, status: 'REJECTED' } });
      if (left === 0) {
        await tx.appraisalSubmission.update({ where: { id: sub.id }, data: { status: SubmissionStatus.SUBMITTED } });
      }
      await tx.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'PROOF_REPLACED',
          entityType: 'ProofVerification',
          entityId: pv.id,
          metadata: { submissionId: sub.id, section: pv.section, oldUrl: url, newUrl },
        },
      });
      return left;
    });
  } catch (e: any) {
    if (e?.message === 'PROOF_ROW_NOT_FOUND') {
      return res.status(409).json({ error: 'That proof is no longer on the form' });
    }
    throw e;
  }

  return res.json({
    message: remaining
      ? `Proof replaced — ${remaining} rejected proof(s) still to replace`
      : 'Proof replaced — your appraisal is back with the reviewer',
    remainingRejected: remaining,
  });
}

// GET /red-list — held/red-listed submissions the caller may manage.
export async function listRedList(req: Request, res: Response) {
  const user = req.user!;
  // Institute-wide for the principal; own department(s) for a HoD or incharge.
  const seesAll = hasAnyRole(user, SEES_ALL);
  const deptIds = deptIdsFor(user, DEPT_REVIEW);

  const subs = await prisma.appraisalSubmission.findMany({
    where: {
      redListed: true,
      ...(seesAll ? {} : { user: { departmentId: { in: deptIds } } }),
    },
    include: {
      user: { select: { id: true, name: true, employeeCode: true, department: { select: { name: true, code: true } } } },
      academicYear: { select: { label: true } },
    },
    orderBy: { heldAt: 'desc' },
  });
  return res.json(subs);
}

// GET /proofs/overview?academicYearId= — one row per faculty in scope with
// their upload counts, for the faculty-wise Uploads page. The principal sees
// all departments; a HoD/incharge sees their own.
//
// Deliberately does NOT call syncProofVerifications (that writes, once per
// submission — far too costly across a whole department). Instead it derives
// the true proof count from the submission rows with the pure enumerateProofs,
// then joins the ProofVerification rows that already exist for their statuses.
// Anything not yet reconciled simply counts as pending, which is what it is.
export async function proofsOverview(req: Request, res: Response) {
  const user = req.user!;
  // Institute-wide for the principal; own department(s) for a HoD or incharge.
  const seesAll = hasAnyRole(user, SEES_ALL);
  const deptIds = deptIdsFor(user, DEPT_REVIEW);

  const academicYearId = typeof req.query.academicYearId === 'string' ? req.query.academicYearId : undefined;
  const year = academicYearId
    ? await prisma.academicYear.findUnique({ where: { id: academicYearId } })
    : await prisma.academicYear.findFirst({ where: { submissionOpen: true }, orderBy: { startDate: 'desc' } });
  if (!year) return res.status(404).json({ error: 'Academic year not found' });

  const submissions = await prisma.appraisalSubmission.findMany({
    where: {
      academicYearId: year.id,
      ...(seesAll ? {} : { user: { departmentId: { in: deptIds } } }),
    },
    include: {
      ...PROOF_INCLUDE,
      user: { select: { id: true, name: true, employeeCode: true, department: { select: { name: true, code: true } } } },
    },
    orderBy: { submissionNumber: 'desc' },
  });

  // Latest submission per faculty (list is submissionNumber desc).
  const latest = new Map<string, (typeof submissions)[number]>();
  for (const s of submissions) if (!latest.has(s.userId)) latest.set(s.userId, s);
  const picked = [...latest.values()];

  const verifications = await prisma.proofVerification.findMany({
    where: { submissionId: { in: picked.map((s) => s.id) } },
    select: { submissionId: true, url: true, status: true },
  });
  const statusByKey = new Map(verifications.map((v) => [`${v.submissionId}::${v.url}`, v.status]));

  const rows = picked.map((sub) => {
    const items = enumerateProofs(sub);
    let verified = 0, rejected = 0, pending = 0;
    for (const it of items) {
      const st = statusByKey.get(`${sub.id}::${it.url}`);
      if (st === 'VERIFIED') verified++;
      else if (st === 'REJECTED') rejected++;
      else pending++;
    }
    const u = (sub as any).user;
    return {
      submissionId: sub.id,
      status: sub.status,
      redListed: sub.redListed,
      submissionNumber: sub.submissionNumber,
      faculty: { id: u.id, name: u.name, employeeCode: u.employeeCode, department: u.department },
      counts: { total: items.length, verified, rejected, pending },
    };
  }).sort((a, b) => a.faculty.name.localeCompare(b.faculty.name));

  return res.json({ year: { id: year.id, label: year.label }, rows });
}

// POST /appraisals/:id/clear-hold — HoD/admin clears the hold after re-upload.
export async function clearHold(req: Request, res: Response) {
  const sub = await prisma.appraisalSubmission.findUnique({
    where: { id: req.params.id },
    include: {
      user: { select: { id: true, name: true, departmentId: true } },
      academicYear: { select: { label: true } },
    },
  });
  if (!sub) return res.status(404).json({ error: 'Not found' });
  if (!canManage(req.user!, sub.userId, sub.user.departmentId)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (!sub.redListed && sub.status !== SubmissionStatus.HOLD) {
    return res.status(400).json({ error: 'Submission is not on hold' });
  }

  await prisma.$transaction(async (tx) => {
    await tx.appraisalSubmission.update({
      where: { id: sub.id },
      data: { status: SubmissionStatus.UNDER_REVIEW, redListed: false, holdReason: null, heldAt: null },
    });
    await tx.auditLog.create({
      data: { userId: req.user!.id, action: 'HOLD_CLEARED', entityType: 'AppraisalSubmission', entityId: sub.id },
    });
  });

  try {
    await enqueueEmail({
      toUserId: sub.userId,
      template: 'hold_cleared',
      payload: { name: sub.user.name, year: sub.academicYear.label, submissionNumber: sub.submissionNumber, submissionId: sub.id },
      dedupeKey: holdClearedKey(sub.id, sub.heldAt),
    });
  } catch (e) {
    console.error('[email] enqueue hold cleared failed:', e);
  }

  return res.json({ message: 'Hold cleared' });
}

// ─── Per-row HoD approval (sections with no proof) ───────────────────────
//
// 4.1, 4.2, 5.1, 5.3 and 5.4 carry no proof file — instead the HoD (or the
// department incharge, or the principal) marks each row approved or not. The
// relation key names the section; mapped here to its Prisma model.
// Relation key (as it appears on the submission payload) → Prisma delegate name.
const APPROVAL_DELEGATE: Record<string, string> = {
  cat4AdminResp: 'cat4AdminResp',
  cat4StudentAct: 'cat4StudentActivity',
  cat5Memberships: 'cat5Membership',
  cat5Differentiators: 'cat5Differentiator',
  cat5Internships: 'cat5Internship',
};

const approvalSchema = z.object({
  key: z.enum(['cat4AdminResp', 'cat4StudentAct', 'cat5Memberships', 'cat5Differentiators', 'cat5Internships']),
  rowId: z.string().min(1),
  // true = approved, false = not approved, null = back to pending.
  approved: z.boolean().nullable(),
});

// POST /appraisals/:id/item-approval — set one row's HoD approval.
export async function setItemApproval(req: Request, res: Response) {
  const sub = await prisma.appraisalSubmission.findUnique({
    where: { id: req.params.id },
    include: { user: { select: { id: true, departmentId: true } } },
  });
  if (!sub) return res.status(404).json({ error: 'Not found' });
  if (!canVerifyProof(req.user!, sub.userId, sub.user.departmentId)) {
    return res.status(403).json({ error: 'Only the HoD or incharge can approve these items' });
  }
  if (!PROOF_CHECK_STATUSES.includes(sub.status)) {
    return res.status(400).json({ error: `These items are approved on the draft and through review — this one is ${sub.status}` });
  }

  const { key, rowId, approved } = approvalSchema.parse(req.body);
  const delegate = APPROVAL_DELEGATE[key];

  // The row must belong to this submission — never approve across submissions.
  const row = await (prisma as any)[delegate].findFirst({ where: { id: rowId, submissionId: sub.id } });
  if (!row) return res.status(404).json({ error: 'Item not found on this submission' });

  await prisma.$transaction(async (tx) => {
    await (tx as any)[delegate].update({ where: { id: rowId }, data: { hodApproved: approved } });
    await tx.auditLog.create({
      data: {
        userId: req.user!.id,
        action: approved === null ? 'ITEM_APPROVAL_CLEARED' : approved ? 'ITEM_APPROVED' : 'ITEM_REJECTED',
        entityType: 'AppraisalItem',
        entityId: rowId,
        metadata: { submissionId: sub.id, section: key },
      },
    });
  });

  return res.json({ message: 'Approval updated' });
}
