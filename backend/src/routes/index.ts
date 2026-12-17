import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { roleGuard } from '../middleware/roleGuard';
import { authLimiter, otpLimiter } from '../middleware/rateLimit';
import { proofUpload, MAX_UPLOAD_MB, MAX_UPLOAD_BYTES, ALLOWED_UPLOAD_MIME } from '../middleware/upload';
import { reviewerGuard } from '../middleware/reviewerGuard';
import { RoleType } from '@prisma/client';
// One source of truth for who may do what — utils/roles.ts.
import {
  MAINTENANCE,
  ROLE_ASSIGN,
  ACCOUNT_ADMIN,
  USER_MANAGE,
  SEES_ALL,
  CONFIG,
  TIER,
  DEPT_REVIEW,
  DEPT_CONTENT_READ,
  EVENT_READ,
  EVENT_MANAGE,
} from '../utils/roles';

import * as auth from '../controllers/authController';
import * as user from '../controllers/userController';
import * as dept from '../controllers/departmentController';
import * as year from '../controllers/academicYearController';
import * as appraisal from '../controllers/appraisalController';
import * as review from '../controllers/reviewController';
import * as finalReview from '../controllers/finalReviewController';
import * as report from '../controllers/reportController';
import * as email from '../controllers/emailController';
import * as audit from '../controllers/auditController';
import * as upload from '../controllers/uploadController';
import * as cadreTarget from '../controllers/cadreTargetController';
import * as reviewWindow from '../controllers/reviewWindowController';
import * as deptReviewWindow from '../controllers/deptReviewWindowController';
import * as verification from '../controllers/verificationController';
import * as draftReview from '../controllers/draftReviewController';
import * as tracking from '../controllers/trackingController';
import * as feedback from '../controllers/feedbackController';
import * as oversight from '../controllers/oversightController';
import * as deptReviewer from '../controllers/deptReviewerController';
import * as proofAssign from '../controllers/proofAssignmentController';
import * as event from '../controllers/eventController';
import type { Request, Response, NextFunction } from 'express';
import multer from 'multer';

// Wrap multer middleware to turn upload errors into clean 400 JSON
function handleUpload(req: Request, res: Response, next: NextFunction) {
  proofUpload.single('file')(req, res, (err: any) => {
    if (err) {
      const msg = err instanceof multer.MulterError
        ? (err.code === 'LIMIT_FILE_SIZE' ? `File too large (max ${MAX_UPLOAD_MB} MB). Upload a smaller file, or paste a link to it instead.` : err.message)
        : err.message;
      return res.status(400).json({ error: msg });
    }
    next();
  });
}

const router = Router();

// Upload rules, so the client can reject an oversized file before spending the
// bandwidth and show the real limit instead of a hardcoded guess.
router.get('/config/uploads', authenticate, (_req, res) =>
  res.json({ maxMb: MAX_UPLOAD_MB, maxBytes: MAX_UPLOAD_BYTES, allowedMime: ALLOWED_UPLOAD_MIME })
);

// Auth
router.post('/auth/login', authLimiter, auth.login);
router.post('/auth/refresh', auth.refresh);
// No `authenticate`: logout must work with an expired access token — it
// resolves the user from the refresh cookie and revokes the session itself.
router.post('/auth/logout', auth.logout);
router.post('/auth/forgot-password', otpLimiter, auth.forgotPassword);
router.post('/auth/reset-password', authLimiter, auth.resetPassword);

// User profile
router.get('/users/me', authenticate, user.getMe);
router.put('/users/me/profile', authenticate, user.updateProfile);
router.post('/users/me/password-otp', authenticate, otpLimiter, user.requestPasswordOtp);
router.post('/users/me/change-password', authenticate, user.changePasswordWithOtp);

// Admin: user management. Account maintenance (list / create / edit /
// deactivate / reactivate / reset password) is open to the institute ADMIN and
// to a DEPT_ADMIN — the controllers confine a DEPT_ADMIN to their own
// department. Role assignment stays ADMIN-only (MAINTENANCE): a dept-admin
// cannot hand out roles. Bulk import is USER_MANAGE, locked to the caller's
// own department in the controller.
// A HoD may create and list accounts in their own department (USER_MANAGE);
// the handlers confine them via accountAdminScope. Editing, deactivating,
// resetting and role assignment stay ACCOUNT_ADMIN / MAINTENANCE below.
router.get('/admin/users', authenticate, roleGuard(USER_MANAGE), user.listUsers);
router.post('/admin/users', authenticate, roleGuard(USER_MANAGE), user.createUser);
router.put('/admin/users/:id', authenticate, roleGuard(ACCOUNT_ADMIN), user.updateUser);
// Soft delete: deactivates the account and stands down its roles. Nothing is
// erased — appraisals, the reviews this user gave, and the audit trail survive.
router.delete('/admin/users/:id', authenticate, roleGuard(ACCOUNT_ADMIN), user.deactivateUser);
router.post('/admin/users/:id/reactivate', authenticate, roleGuard(ACCOUNT_ADMIN), user.reactivateUser);
router.post('/admin/users/:id/reset-password', authenticate, roleGuard(ACCOUNT_ADMIN), user.adminResetPassword);
router.post('/admin/users/:id/roles', authenticate, roleGuard(ROLE_ASSIGN), user.assignRole);
router.delete('/admin/users/:id/roles/:roleId', authenticate, roleGuard(ROLE_ASSIGN), user.revokeRole);

// HoD appoints / stands down department reviewers (incharges). Locked to the
// REVIEWER role and the HoD's own department inside the controller.
router.get('/department/reviewers', authenticate, roleGuard([RoleType.HOD]), deptReviewer.listDeptReviewers);
router.post('/department/reviewers', authenticate, roleGuard([RoleType.HOD]), deptReviewer.addDeptReviewer);
router.delete('/department/reviewers/:userId', authenticate, roleGuard([RoleType.HOD]), deptReviewer.removeDeptReviewer);

// Per-proof reviewer assignment. The board + assign/unassign are HoD-only; a
// reviewer reads their own worklist.
router.get('/proof-assignments', authenticate, roleGuard([RoleType.HOD]), proofAssign.getAssignmentBoard);
router.post('/proof-assignments', authenticate, roleGuard([RoleType.HOD]), proofAssign.assignProofs);
router.post('/proof-assignments/unassign', authenticate, roleGuard([RoleType.HOD]), proofAssign.unassignProofs);
router.get('/proof-assignments/mine', authenticate, roleGuard([RoleType.REVIEWER]), proofAssign.myAssignedProofs);
// Offline per-type backup ZIP (index workbook + uploaded proof files). HoD gets
// the whole department's proofs of the type; a reviewer only their assigned.
router.get('/proof-assignments/backup', authenticate, roleGuard([RoleType.HOD, RoleType.REVIEWER]), proofAssign.downloadBackup);
router.get('/admin/users/bulk-import/template', authenticate, roleGuard(USER_MANAGE), user.bulkImportTemplate);
router.post('/admin/users/bulk-import', authenticate, roleGuard(USER_MANAGE), user.bulkImportUsers);

// Admin: departments
// Departments are structural: the dean owns them as configuration, and the
// maintenance admin — who creates accounts and assigns them to departments —
// may add and manage them too.
const DEPT_ADMIN_SET = [...CONFIG, RoleType.ADMIN];
router.get('/admin/departments', authenticate, dept.listDepartments);
router.post('/admin/departments', authenticate, roleGuard(DEPT_ADMIN_SET), dept.createDepartment);
router.put('/admin/departments/:id', authenticate, roleGuard(DEPT_ADMIN_SET), dept.updateDepartment);
// Soft delete: deactivates the department. Nothing attached to it is removed.
router.delete('/admin/departments/:id', authenticate, roleGuard(DEPT_ADMIN_SET), dept.deleteDepartment);
router.post('/admin/departments/:id/reactivate', authenticate, roleGuard(DEPT_ADMIN_SET), dept.reactivateDepartment);

// Public departments (for forms)
router.get('/departments', authenticate, dept.listDepartments);

// Public: academic years (any auth user, for dropdowns)
router.get('/academic-years', authenticate, year.listAcademicYears);

// Dean: academic years — opening and closing the year is a dean decision.
router.get('/admin/academic-years', authenticate, roleGuard(CONFIG), year.listAcademicYears);
router.post('/admin/academic-years', authenticate, roleGuard(CONFIG), year.createAcademicYear);
router.put('/admin/academic-years/:id', authenticate, roleGuard(CONFIG), year.updateAcademicYear);

// Dean: cadre eligibility targets (W1)
router.get('/admin/cadre-targets', authenticate, roleGuard(CONFIG), cadreTarget.listCadreTargets);
router.post('/admin/cadre-targets', authenticate, roleGuard(CONFIG), cadreTarget.createCadreTarget);
router.post('/admin/cadre-targets/seed-defaults', authenticate, roleGuard(CONFIG), cadreTarget.seedDefaultCadreTargets);
router.put('/admin/cadre-targets/:id', authenticate, roleGuard(CONFIG), cadreTarget.updateCadreTarget);
router.delete('/admin/cadre-targets/:id', authenticate, roleGuard(CONFIG), cadreTarget.deleteCadreTarget);

// (Per-cadre tier thresholds removed 2026-09-28 — the dean/principal allocate a
// faculty's tier by hand on the tracking page, so the auto-threshold sets are
// gone. The FAPA cadre TARGETS above remain the only requirement definition.)

// Appraisals
router.get('/appraisals', authenticate, appraisal.listAppraisals);
router.get('/appraisals/claimants', authenticate, appraisal.getClaimedAuthors);
router.post('/appraisals', authenticate, appraisal.createAppraisal);
router.get('/appraisals/:id', authenticate, appraisal.getAppraisal);
router.put('/appraisals/:id', authenticate, appraisal.updateAppraisal);
router.post('/appraisals/:id/submit', authenticate, appraisal.submitAppraisal);
router.post('/appraisals/:id/withdraw', authenticate, appraisal.withdrawAppraisal);
// HoD unlocks/relocks a single faculty's draft during a review lock.
router.post('/appraisals/:id/edit-lock', authenticate, roleGuard([RoleType.HOD, ...SEES_ALL]), appraisal.setEditLock);
router.get('/appraisals/:id/score', authenticate, appraisal.getScore);
router.get('/appraisals/:id/target-status', authenticate, feedback.getTargetStatus);

// Reviews — the department layer. The admin holds no appraisal content.
router.get('/reviews/pending', authenticate, roleGuard(DEPT_REVIEW), review.listPendingReviews);
router.post('/appraisals/:id/review', authenticate, roleGuard(DEPT_REVIEW), reviewerGuard, review.submitReview);
router.get('/appraisals/:id/review', authenticate, review.getReview);

// Draft carry-over (2026-09-19): the department checks a draft's proofs during
// the year, and the HoD notes provisional marks that pre-fill the real review.
// Who may read/write is decided per submission in the controller.
// Submission-level review is the HoD's; a plain reviewer works only from their
// assigned proofs (/proof-assignments/mine), never the whole department's drafts.
router.get('/reviews/drafts', authenticate, roleGuard([RoleType.HOD, ...SEES_ALL]), draftReview.listDrafts);
router.get('/appraisals/:id/draft-review', authenticate, draftReview.getDraftReview);
router.put('/appraisals/:id/draft-review', authenticate, draftReview.putDraftReview);
// The faculty-safe slice of a draft review: the HoD's note, once shared.
router.get('/appraisals/:id/shared-note', authenticate, draftReview.getSharedDraftNote);

// Final review — the scrutinizer layer above the HoD, assigned by the dean.
router.get('/final-reviewers/pool', authenticate, roleGuard(CONFIG), finalReview.listScrutinizerPool);
// Path unchanged (the frontend still calls /admin/...); only the role moved.
router.post('/admin/appraisals/:id/final-reviewers', authenticate, roleGuard(CONFIG), finalReview.assignFinalReviewers);
router.get('/appraisals/:id/final-reviews', authenticate, finalReview.getFinalReviews);
router.get('/final-reviews/pending', authenticate, finalReview.getPendingFinalReviews);
router.post('/appraisals/:id/final-review', authenticate, finalReview.submitFinalReview);

// W2 — proof verification + red-list
// Owner may read their own list (it drives the "Rejected proofs" card);
// listProofs checks owner / same-dept HoD or incharge / principal itself.
router.get('/appraisals/:id/proofs', authenticate, verification.listProofs);
router.post('/appraisals/:id/proofs/verify', authenticate, roleGuard([...DEPT_REVIEW, RoleType.DEAN, ...SEES_ALL]), verification.verifyProof);
// Per-row HoD yes/no approval for the no-proof sections (4.1, 4.2, 5.1, 5.3, 5.4).
router.post('/appraisals/:id/item-approval', authenticate, roleGuard([...DEPT_REVIEW, ...SEES_ALL]), verification.setItemApproval);
// Faculty replaces a rejected proof before the correction deadline (owner-only).
router.post('/appraisals/:id/proofs/replace', authenticate, verification.replaceProof);
// Faculty-wise uploads overview (counts per faculty) for the Uploads page.
router.get('/proofs/overview', authenticate, roleGuard([...DEPT_REVIEW, ...SEES_ALL]), verification.proofsOverview);
router.get('/red-list', authenticate, roleGuard([...DEPT_REVIEW, ...SEES_ALL]), verification.listRedList);
router.post('/appraisals/:id/clear-hold', authenticate, roleGuard([...DEPT_REVIEW, ...SEES_ALL]), verification.clearHold);

// W3 — criteria tracking / tier / eligibility (HoD own dept; TIER institute-wide)
router.get('/tracking', authenticate, roleGuard([RoleType.HOD, ...TIER]), tracking.getTracking);
// Department events. DEPT_ADMIN / HoD enter and read their own department;
// EVENT_ADMIN is the institute-wide events oversight role — it reads and
// reports every department but does not enter/edit (EVENT_MANAGE vs EVENT_READ).
// Static /events/report/* must stay before /events/:id.
router.get('/events', authenticate, roleGuard(EVENT_READ), event.listEvents);
router.get('/events/report/excel', authenticate, roleGuard(EVENT_READ), event.eventsReportExcel);
router.get('/events/report/pdf', authenticate, roleGuard(EVENT_READ), event.eventsReportPdf);
router.get('/events/report/summary-pdf', authenticate, roleGuard(EVENT_READ), event.eventsSummaryPdf);
router.get('/events/report/consolidated-excel', authenticate, roleGuard(EVENT_READ), event.eventsConsolidatedExcel);
router.get('/events/:id', authenticate, roleGuard(EVENT_READ), event.getEvent);
router.post('/events', authenticate, roleGuard(EVENT_MANAGE), event.createEvent);
router.put('/events/:id', authenticate, roleGuard(EVENT_MANAGE), event.updateEvent);
router.delete('/events/:id', authenticate, roleGuard(EVENT_MANAGE), event.deleteEvent);
// W5 — segregated cadre+tier report export
router.get('/tracking/export', authenticate, roleGuard([RoleType.HOD, ...TIER]), tracking.exportTracking);
// W4 — quarterly snapshot manual trigger (cron runs it at quarter-end)
router.post('/admin/tracking/snapshot', authenticate, roleGuard(CONFIG), tracking.runSnapshot);
// Manual tier assignment — the dean (or a special scrutinizer) sets a faculty's
// T1/T2/T3 for the year.
router.put('/admin/faculty-tiers', authenticate, roleGuard(TIER), tracking.setFacultyTier);

// W8 — dean-configured quarterly review windows (automation fires on end date)
router.get('/admin/review-windows', authenticate, roleGuard(CONFIG), reviewWindow.listReviewWindows);
router.put('/admin/review-windows', authenticate, roleGuard(CONFIG), reviewWindow.upsertReviewWindow);
router.delete('/admin/review-windows/:id', authenticate, roleGuard(CONFIG), reviewWindow.deleteReviewWindow);
// Mass-mail gate: preview, arm/disarm, release held mail (dean + principal).
router.get('/admin/review-windows/:id/preview', authenticate, roleGuard(CONFIG), reviewWindow.previewReviewWindow);
router.post('/admin/review-windows/:id/arm', authenticate, roleGuard(CONFIG), reviewWindow.armReviewWindow);
router.post('/admin/review-windows/:id/disarm', authenticate, roleGuard(CONFIG), reviewWindow.disarmReviewWindow);
router.post('/admin/review-windows/:id/release', authenticate, roleGuard(CONFIG), reviewWindow.releaseReviewWindow);

// W8b — per-department review windows, set by the department's HoD inside the
// dean's quarter bounds (dean/principal may set any department's too).
router.get('/dept-review-windows', authenticate, roleGuard([RoleType.HOD, ...CONFIG, ...SEES_ALL]), deptReviewWindow.listDeptReviewWindows);
router.put('/dept-review-windows', authenticate, roleGuard([RoleType.HOD, ...CONFIG, ...SEES_ALL]), deptReviewWindow.upsertDeptReviewWindow);
// Phase 2 — HoD inactivity list + manual reminder (before :id so they don't match it).
router.get('/dept-review-windows/activity', authenticate, roleGuard([RoleType.HOD, ...CONFIG, ...SEES_ALL]), deptReviewWindow.getDeptActivity);
router.post('/dept-review-windows/remind', authenticate, roleGuard([RoleType.HOD, ...CONFIG, ...SEES_ALL]), deptReviewWindow.remindDeptFaculty);
router.delete('/dept-review-windows/:id', authenticate, roleGuard([RoleType.HOD, ...CONFIG, ...SEES_ALL]), deptReviewWindow.deleteDeptReviewWindow);

// W6 — HoD feedback, per period (four quarters + the final annual).
router.get('/appraisals/:id/feedbacks', authenticate, feedback.listFeedbacks);
router.get('/appraisals/:id/feedback', authenticate, feedback.getFeedback);
router.put('/appraisals/:id/feedback', authenticate, roleGuard([RoleType.HOD, ...SEES_ALL]), feedback.saveFeedback);
router.post('/appraisals/:id/feedback/issue', authenticate, roleGuard([RoleType.HOD, ...SEES_ALL]), feedback.issueFeedback);
// Visibility is decided in the controller (owner vs HoD/principal), as for GET feedback.
router.get('/appraisals/:id/feedback/pdf', authenticate, feedback.downloadFeedbackPdf);

// Force actions — the dean and the principal, not the maintenance account.
router.get('/appraisals/:id/pdf', authenticate, appraisal.downloadAppraisalPdf);
router.post('/admin/appraisals/:id/unlock', authenticate, roleGuard(CONFIG), review.adminUnlock);
router.post('/admin/appraisals/:id/reopen-review', authenticate, roleGuard(CONFIG), review.adminReopenReview);
router.post('/admin/appraisals/:id/assign-reviewer', authenticate, roleGuard(CONFIG), review.adminAssignReviewer);

// FPGP v2 — feature retired; controller/service/UI code removed 2026-09-13.
// The DB models (FPGPPlan etc.) are kept so historical data survives.

// Oversight dashboard — dean + principal. Cat 6 / the /550 average goes to the
// principal only (utils/reviewVisibility decides, inside the controller).
router.get('/oversight/summary', authenticate, roleGuard(CONFIG), oversight.getOversightSummary);

// Reports — HoD for their own department, dean and principal institute-wide.
// EVENT_ADMIN is the institute-wide events+research oversight role: it reads the
// reports and analytics across every department (campus scope in the controller
// via reportUserWhere), but holds no appraisal-write or configuration power.
const REPORT_READ = [...DEPT_CONTENT_READ, RoleType.EVENT_ADMIN];
const ANALYTICS_READ = [...DEPT_CONTENT_READ, RoleType.REVIEWER, RoleType.EVENT_ADMIN];
router.get('/reports/department', authenticate, roleGuard(REPORT_READ), report.getDeptReport);
router.get('/reports/criteria', authenticate, roleGuard(REPORT_READ), report.getCriteriaReport);
router.get('/reports/institute', authenticate, roleGuard(CONFIG), report.getInstituteReport);
router.get('/reports/export', authenticate, roleGuard(REPORT_READ), report.exportReport);
// Per-department appraisal Excel in the institute's output format. HoD exports
// their own dept (Tier/Eligibility hidden); dean/principal pick any dept and
// get those two columns. Controller enforces the dept scope.
router.get('/reports/appraisal-excel', authenticate, roleGuard(REPORT_READ), report.exportAppraisalExcel);
// Per-department quarterly review summary PDF (snapshot + issued HoD feedback).
// HoD exports their own dept; dean/principal pick any. Controller enforces scope.
router.get('/reports/quarterly-summary', authenticate, roleGuard(REPORT_READ), report.exportQuarterlyDeptPdf);
// Quarterly summary (Excel): Emp ID, Name, Targets Achieved, HoD Review — per dept + quarter.
router.get('/reports/iqac-excel', authenticate, roleGuard(REPORT_READ), report.exportIqacQuarterlyExcel);
// Publications (Excel): one row per publication across all 2.1 types, every IQAC field.
router.get('/reports/publications-excel', authenticate, roleGuard(REPORT_READ), report.exportPublicationsExcel);
router.get('/reports/patents-excel', authenticate, roleGuard(REPORT_READ), report.exportPatentsExcel);
router.get('/reports/projects-excel', authenticate, roleGuard(REPORT_READ), report.exportProjectsExcel);
// Analytics dashboard: aggregated research output (HoD = own dept, dean/principal
// /EVENT_ADMIN = campus). A department REVIEWER is allowed too, narrowed inside
// the handler to the proof types assigned to them.
router.get('/reports/analytics', authenticate, roleGuard(ANALYTICS_READ), report.getAnalytics);
// Analytics as a workbook (summary + by department / faculty / indexing / type).
router.get('/reports/analytics-excel', authenticate, roleGuard(ANALYTICS_READ), report.exportAnalyticsExcel);
// Year-wise aggregate counts (publications by category, patents, projects); all
// years or the selected one.
router.get('/reports/analytics-summary-excel', authenticate, roleGuard(ANALYTICS_READ), report.exportAnalyticsSummaryExcel);
// Analytics drill-down: one type (publications|patents|projects) filtered by date + status.
// A reviewer may open a drill-down only for a type they hold — the controller
// enforces the held-type gate (403 otherwise); here REVIEWER is merely admitted.
router.get('/reports/analytics-detail', authenticate, roleGuard(ANALYTICS_READ), report.getAnalyticsDetail);
router.get('/reports/analytics-detail-excel', authenticate, roleGuard(ANALYTICS_READ), report.exportAnalyticsDetailExcel);

// Admin: email notifications. A DEPT_ADMIN may READ the queue (scoped to their
// department's recipients in the controller); retrying and manually triggering
// sends stay ADMIN-only.
router.get('/admin/emails', authenticate, roleGuard(ACCOUNT_ADMIN), email.listEmails);
router.post('/admin/emails/:id/retry', authenticate, roleGuard(MAINTENANCE), email.retryEmail);
router.post('/admin/emails/trigger', authenticate, roleGuard(MAINTENANCE), email.manualTrigger);

// File upload (proof attachments) — any authenticated user
router.post('/uploads/proof', authenticate, handleUpload, upload.uploadProof);
router.delete('/uploads/proof', authenticate, upload.deleteProof);
router.get('/uploads/file/:filename', authenticate, upload.serveProof);

// Admin: audit log. A DEPT_ADMIN sees only entries concerning their department
// (scoped in the controller); the action list is harmless metadata.
router.get('/admin/audit', authenticate, roleGuard(ACCOUNT_ADMIN), audit.listAuditLogs);
router.get('/admin/audit/actions', authenticate, roleGuard(ACCOUNT_ADMIN), audit.listAuditActions);

export default router;
