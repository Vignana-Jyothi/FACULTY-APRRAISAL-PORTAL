import cron from 'node-cron';
import prisma from '../utils/prismaClient';
import { enqueueEmail } from '../services/emailService';
import { istDaysBetween } from '../services/deptReviewWindow';
import { enumerateProofs, PROOF_INCLUDE } from '../services/proofService';

// Faculty are reminded this many days before their department's review week
// starts, so they can finalise before the draft freezes.
const REVIEW_WEEK_REMINDER_OFFSETS = [3, 1];

const fmtDay = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/**
 * Daily 9 AM: draft reminders (at most weekly per faculty) + reviewer digest (daily).
 * Cron: "0 9 * * *" (Asia/Kolkata default since server local)
 */

// The draft now stays open all year (it can only be submitted once the Q4
// review is over), so a daily nudge would mail every faculty almost every day.
// Owner decision 2026-09-19: at most one reminder a week, and only after a full
// week without edits.
const DRAFT_REMINDER_MIN_DAYS_SINCE_EDIT = 7;

/**
 * ISO-8601 week of a date, as "2026-W38". Used as the draft reminder's dedupe
 * key, so the daily job sends a faculty at most one reminder per calendar week
 * however many days it runs.
 */
export function isoWeek(d: Date): string {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = date.getUTCDay() || 7; // Monday = 1 ... Sunday = 7
  date.setUTCDate(date.getUTCDate() + 4 - day); // Thursday of this week decides the year
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

async function sendDraftReminders() {
  console.log('[cron] Running draft reminders');
  const openYears = await prisma.academicYear.findMany({ where: { submissionOpen: true } });
  if (openYears.length === 0) return;

  for (const year of openYears) {
    const drafts = await prisma.appraisalSubmission.findMany({
      where: {
        academicYearId: year.id,
        status: 'DRAFT',
      },
      include: { user: true },
    });

    for (const sub of drafts) {
      // Skip if user has no email or opted out
      if (!sub.user.email || !sub.user.emailOptIn) continue;

      // Skip if edited within last N days
      const lastEdit = sub.updatedAt;
      const daysSinceEdit = Math.floor((Date.now() - new Date(lastEdit).getTime()) / (1000 * 60 * 60 * 24));
      if (daysSinceEdit < DRAFT_REMINDER_MIN_DAYS_SINCE_EDIT) continue;

      const week = isoWeek(new Date());
      const daysLeft = Math.ceil((new Date(year.endDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24));

      await enqueueEmail({
        toUserId: sub.userId,
        template: 'draft_reminder',
        payload: {
          name: sub.user.name,
          year: year.label,
          windowCloses: new Date(year.endDate).toLocaleDateString(),
          daysLeft: Math.max(0, daysLeft),
        },
        // At most one per submission per calendar week (see isoWeek).
        dedupeKey: `draft_reminder:${sub.id}:${week}`,
        honorOptIn: true,
      });
    }
  }
}

async function sendReviewerDigest() {
  console.log('[cron] Running reviewer digest');
  // Find all users with HOD/REVIEWER role
  const reviewers = await prisma.user.findMany({
    where: {
      isActive: true,
      userRoles: { some: { role: { in: ['HOD', 'REVIEWER'] } } },
    },
    include: { userRoles: true },
  });

  for (const reviewer of reviewers) {
    if (!reviewer.email) continue;
    const deptIds = reviewer.userRoles
      .filter((r) => r.role === 'HOD' || r.role === 'REVIEWER')
      .map((r) => r.departmentId)
      .filter(Boolean) as string[];
    if (deptIds.length === 0) continue;

    const pending = await prisma.appraisalSubmission.findMany({
      where: {
        status: { in: ['SUBMITTED', 'UNDER_REVIEW'] },
        user: { departmentId: { in: deptIds } },
      },
      include: {
        user: { select: { name: true } },
        academicYear: { select: { label: true } },
      },
      orderBy: { submittedAt: 'asc' },
      take: 20,
    });

    if (pending.length === 0) continue;

    const items = pending.map((p) => ({
      name: p.user.name,
      year: p.academicYear.label,
      daysWaiting: p.submittedAt ? Math.floor((Date.now() - new Date(p.submittedAt).getTime()) / (1000 * 60 * 60 * 24)) : 0,
    }));

    const today = new Date().toISOString().slice(0, 10);
    await enqueueEmail({
      toUserId: reviewer.id,
      template: 'reviewer_daily_digest',
      payload: {
        name: reviewer.name,
        pendingCount: pending.length,
        items,
      },
      dedupeKey: `reviewer_digest:${reviewer.id}:${today}`,
      honorOptIn: true,
    });
  }
}

/**
 * Daily: remind each department's faculty that their review week is coming up
 * (so they finalise before the draft freezes). Fires at the fixed offsets
 * before the window's start date, deduped per faculty + window + offset.
 */
async function sendReviewWeekReminders(at: Date = new Date()) {
  const windows = await prisma.deptReviewWindow.findMany({
    where: { enabled: true, startDate: { gte: at } },
    include: { academicYear: { select: { label: true } } },
  });
  for (const w of windows) {
    const daysUntil = istDaysBetween(at, new Date(w.startDate));
    if (!REVIEW_WEEK_REMINDER_OFFSETS.includes(daysUntil)) continue;

    const faculty = await prisma.user.findMany({
      where: {
        isActive: true,
        departmentId: w.departmentId,
        emailOptIn: true,
        userRoles: { some: { role: 'FACULTY' } },
      },
      select: { id: true, name: true },
    });
    for (const f of faculty) {
      await enqueueEmail({
        toUserId: f.id,
        template: 'review_week_approaching',
        payload: {
          name: f.name, year: w.academicYear.label, quarter: w.quarter,
          startsOn: fmtDay(w.startDate), endsOn: fmtDay(w.endDate), daysUntil,
        },
        dedupeKey: `review_week_approaching:${f.id}:${w.id}:${daysUntil}`,
        honorOptIn: true,
      });
    }
  }
}

/**
 * Daily: remind each reviewer who has proof-group assignments this year that
 * they still have PENDING proofs to verify in their assigned sections. Deduped
 * per reviewer + open year + day, so at most one mail a day. HoDs are not
 * nudged here — they get the reviewer_daily_digest and own the whole dept.
 */
async function sendReviewerAssignmentReminders() {
  console.log('[cron] Running reviewer assignment reminders');
  const openYears = await prisma.academicYear.findMany({ where: { submissionOpen: true }, select: { id: true, label: true } });
  if (!openYears.length) return;

  for (const year of openYears) {
    const assignments = await prisma.proofSectionAssignment.findMany({
      where: { academicYearId: year.id },
      select: { reviewerId: true, section: true, departmentId: true },
    });
    if (!assignments.length) continue;

    // reviewer -> held "deptId::section" keys
    const heldByReviewer = new Map<string, Set<string>>();
    for (const a of assignments) {
      const set = heldByReviewer.get(a.reviewerId) ?? new Set<string>();
      set.add(`${a.departmentId}::${a.section}`);
      heldByReviewer.set(a.reviewerId, set);
    }

    // Latest submission per faculty in the relevant departments.
    const deptIds = [...new Set(assignments.map((a) => a.departmentId))];
    const subs = await prisma.appraisalSubmission.findMany({
      where: { academicYearId: year.id, user: { departmentId: { in: deptIds } } },
      include: { ...PROOF_INCLUDE, user: { select: { id: true, name: true, departmentId: true } } },
      orderBy: { submissionNumber: 'desc' },
    });
    const latest = new Map<string, (typeof subs)[number]>();
    for (const s of subs) if (!latest.has(s.userId)) latest.set(s.userId, s);
    const picked = [...latest.values()];
    if (!picked.length) continue;

    const verifications = await prisma.proofVerification.findMany({
      where: { submissionId: { in: picked.map((s) => s.id) } },
      select: { submissionId: true, url: true, status: true },
    });
    const statusBy = new Map(verifications.map((v) => [`${v.submissionId}::${v.url}`, v.status]));

    for (const [reviewerId, held] of heldByReviewer) {
      const counts = new Map<string, number>(); // section -> pending count
      const seen = new Set<string>();
      for (const sub of picked) {
        const u = (sub as any).user;
        for (const p of enumerateProofs(sub)) {
          if (!held.has(`${u.departmentId}::${p.section}`)) continue;
          const key = `${sub.id}::${p.url}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const status = statusBy.get(key) ?? 'PENDING';
          if (status !== 'PENDING') continue; // already acted on (verified/rejected/needs-more)
          counts.set(p.section, (counts.get(p.section) ?? 0) + 1);
        }
      }
      const pendingCount = [...counts.values()].reduce((a, b) => a + b, 0);
      if (!pendingCount) continue;

      const reviewer = await prisma.user.findUnique({ where: { id: reviewerId }, select: { name: true, email: true } });
      if (!reviewer?.email) continue;
      const today = new Date().toISOString().slice(0, 10);
      await enqueueEmail({
        toUserId: reviewerId,
        template: 'reviewer_assignment_reminder',
        payload: {
          name: reviewer.name, year: year.label, pendingCount,
          sections: [...counts.entries()].map(([section, count]) => ({ section, count })),
        },
        dedupeKey: `reviewer_assignment_reminder:${reviewerId}:${year.id}:${today}`,
        honorOptIn: true,
      });
    }
  }
}

export function startReminderCrons() {
  // Daily at 9:00 AM server time
  cron.schedule('0 9 * * *', async () => {
    try { await sendDraftReminders(); } catch (e) { console.error('[cron] draft reminders error:', e); }
    try { await sendReviewerDigest(); } catch (e) { console.error('[cron] reviewer digest error:', e); }
    try { await sendReviewerAssignmentReminders(); } catch (e) { console.error('[cron] reviewer assignment reminders error:', e); }
    try { await sendReviewWeekReminders(); } catch (e) { console.error('[cron] review-week reminders error:', e); }
  });
  console.log('[cron] Reminder crons scheduled (daily 09:00)');
}

// Manual trigger (for admin "Send now" button)
export async function triggerDraftReminders() { return sendDraftReminders(); }
export async function triggerReviewerDigest() { return sendReviewerDigest(); }
export async function triggerReviewerAssignmentReminders() { return sendReviewerAssignmentReminders(); }
export async function triggerReviewWeekReminders(at?: Date) { return sendReviewWeekReminders(at); }
