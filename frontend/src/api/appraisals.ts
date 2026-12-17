import api from './client';

export const appraisalApi = {
  list: (params?: Record<string, string>) =>
    api.get('/appraisals', { params }).then((r) => r.data),
  get: (id: string) => api.get(`/appraisals/${id}`).then((r) => r.data),
  // Who already claimed each 2.1 paper in my department (name only, by title key).
  claimants: (): Promise<{ claims: { titleKey: string; name: string }[] }> =>
    api.get('/appraisals/claimants').then((r) => r.data),
  create: (academicYearId: string) =>
    api.post('/appraisals', { academicYearId }).then((r) => r.data),
  update: (id: string, data: any) =>
    api.put(`/appraisals/${id}`, data).then((r) => r.data),
  submit: (id: string) =>
    api.post(`/appraisals/${id}/submit`).then((r) => r.data),
  withdraw: (id: string) =>
    api.post(`/appraisals/${id}/withdraw`).then((r) => r.data),
  getScore: (id: string) =>
    api.get(`/appraisals/${id}/score`).then((r) => r.data),
  // Faculty-safe target progress for the dashboard bar: target rows plus how
  // many are met. No cadre, tier or eligibility verdict.
  getTargetStatus: (id: string): Promise<TargetStatus> =>
    api.get(`/appraisals/${id}/target-status`).then((r) => r.data),
  getReview: (id: string) =>
    api.get(`/appraisals/${id}/review`).then((r) => r.data),
  submitReview: (id: string, data: any) =>
    api.post(`/appraisals/${id}/review`, data).then((r) => r.data),
  downloadPdf: (id: string) =>
    api.get(`/appraisals/${id}/pdf`, { responseType: 'blob' }).then((r) => r.data),
  // The HoD's provisional marks on a draft. Never readable by the owner; the
  // dean gets it without Cat 6. `null` when none has been written.
  getDraftReview: (id: string): Promise<DraftReview | null> =>
    api.get(`/appraisals/${id}/draft-review`).then((r) => r.data),
  saveDraftReview: (id: string, data: DraftReviewInput): Promise<DraftReview> =>
    api.put(`/appraisals/${id}/draft-review`, data).then((r) => r.data),
  // The HoD's shared note, faculty-readable. `null` when nothing is shared.
  getSharedNote: (id: string): Promise<SharedDraftNote | null> =>
    api.get(`/appraisals/${id}/shared-note`).then((r) => r.data),
};

export interface TargetRow {
  label: string;
  required: number;
  current: number;
  achieved: boolean;
  left: number;
  status: string;
}
export interface TargetStatus {
  year: string;
  rows: TargetRow[];
  achieved: number;
  total: number;
  achievedText: string;
  leftText: string;
}

export interface DraftReviewInput {
  cat1Score?: number | null;
  cat2Score?: number | null;
  cat3Score?: number | null;
  cat4Score?: number | null;
  cat5Score?: number | null;
  cat6Punctuality?: number | null;
  cat6Professionalism?: number | null;
  cat6Willingness?: number | null;
  cat6Cordiality?: number | null;
  cat6Classroom?: number | null;
  overallComment?: string | null;
  // When true, the faculty may read overallComment (the note only).
  shareNote?: boolean;
}

export interface SharedDraftNote {
  note: string;
  sharedAt: string;
}

export interface DraftReview extends DraftReviewInput {
  id: string;
  submissionId: string;
  reviewerId: string;
  createdAt: string;
  updatedAt: string;
}

/** One draft in progress, as `GET /reviews/drafts` returns it. */
export interface DraftInProgressRow {
  submissionId: string;
  submissionNumber: number;
  updatedAt: string;
  academicYear: { id: string; label: string };
  faculty: { id: string; name: string; employeeCode: string; department?: { name: string; code: string } | null };
  draftReviewedAt: string | null;
  /** Quarters whose feedback the HoD has issued (verified). */
  issuedQuarters: Array<'Q1' | 'Q2' | 'Q3' | 'Q4'>;
  /** Earliest quarter whose fill window ended but is not yet reviewed, or null. */
  currentReviewQuarter: 'Q1' | 'Q2' | 'Q3' | 'Q4' | null;
  /** True when a quarter is waiting to be verified — sorted to the top. */
  needsReview: boolean;
  /** The quarter the faculty is locked for (ended, unissued, not grandfathered), or null. */
  lockQuarter: 'Q1' | 'Q2' | 'Q3' | 'Q4' | null;
  /** True when the HoD has unlocked this faculty's draft during a lock. */
  editUnlocked: boolean;
  /** True when the faculty's draft is currently locked for review. */
  locked: boolean;
  counts: { total: number; verified: number; rejected: number; pending: number };
}

export const reviewApi = {
  listPending: () => api.get('/reviews/pending').then((r) => r.data),
  listDrafts: (): Promise<DraftInProgressRow[]> => api.get('/reviews/drafts').then((r) => r.data),
  setEditLock: (id: string, unlocked: boolean): Promise<{ editUnlocked: boolean }> =>
    api.post(`/appraisals/${id}/edit-lock`, { unlocked }).then((r) => r.data),
};

export interface FinalReviewRow {
  id: string;
  submissionId: string;
  reviewerId: string;
  decision: 'PENDING' | 'APPROVED' | 'REJECTED';
  comment: string | null;
  decidedAt: string | null;
  reviewer?: { id: string; name: string; employeeCode: string };
  submission?: any;
}

/** A member of the standing scrutinizer pool, as `GET /final-reviewers/pool`
 *  returns it — already filtered to SCRUTINIZER / SPECIAL_SCRUTINIZER. */
export interface ScrutinizerPoolRow {
  id: string;
  name: string;
  employeeCode: string;
  designation: string | null;
  department: { id: string; name: string; code: string } | null;
  roles: string[];
  special: boolean;
}

// The dean-assigned 2-reviewer layer above the HoD.
export const finalReviewApi = {
  // Dean/principal only. Replaces listing every user via the admin route,
  // which is maintenance-admin-only and 403s for the dean.
  pool: (): Promise<ScrutinizerPoolRow[]> =>
    api.get('/final-reviewers/pool').then((r) => r.data),
  assign: (id: string, reviewerIds: string[]) =>
    api.post(`/admin/appraisals/${id}/final-reviewers`, { reviewerIds }).then((r) => r.data),
  list: (id: string): Promise<FinalReviewRow[]> =>
    api.get(`/appraisals/${id}/final-reviews`).then((r) => r.data),
  pending: (): Promise<FinalReviewRow[]> =>
    api.get('/final-reviews/pending').then((r) => r.data),
  decide: (id: string, decision: 'APPROVED' | 'REJECTED', comment?: string) =>
    api.post(`/appraisals/${id}/final-review`, { decision, comment }).then((r) => r.data),
};

export const adminApi = {
  unlock: (id: string) =>
    api.post(`/admin/appraisals/${id}/unlock`).then((r) => r.data),
  // Sends a decided appraisal back to SUBMITTED for the HoD to review again.
  // Unlike unlock, the faculty is not involved and their form stays locked.
  reopenReview: (id: string, reason: string) =>
    api.post(`/admin/appraisals/${id}/reopen-review`, { reason }).then((r) => r.data),
  assignReviewer: (id: string, reviewerId: string) =>
    api.post(`/admin/appraisals/${id}/assign-reviewer`, { reviewerId }).then((r) => r.data),
};
