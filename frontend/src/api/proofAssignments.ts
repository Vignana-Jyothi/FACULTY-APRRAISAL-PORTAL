import api from './client';

export const PROOF_TYPES = ['PUBLICATION', 'PATENT', 'PROJECT', 'PARTICIPATION'] as const;
export type ProofType = (typeof PROOF_TYPES)[number];

export const TYPE_LABELS: Record<ProofType, string> = {
  PUBLICATION: 'Publications',
  PATENT: 'Patents / IPR',
  PROJECT: 'Projects',
  PARTICIPATION: 'Faculty participation',
};

export interface BoardReviewer { id: string; name: string; employeeCode: string }

export interface BoardGroup {
  group: string;
  label: string;
  detail: string;
  type: ProofType;
  proofCount: number;
  facultyCount: number;
  assignedReviewerId: string | null;
  assignedReviewerName: string | null;
  mixed: boolean;
}

export interface AssignmentBoard {
  year: { id: string; label: string };
  reviewers: BoardReviewer[];
  groups: BoardGroup[];
}

export interface MineProof {
  submissionId: string;
  url: string;
  section: string;
  item: string;
  status: 'PENDING' | 'VERIFIED' | 'REJECTED';
  type: ProofType | null;
  faculty: { id: string; name: string; employeeCode: string };
  submissionNumber: number | string;
}

export interface MineResponse {
  year: { id: string; label: string };
  proofs: MineProof[];
}

export const proofAssignmentApi = {
  getBoard: (academicYearId?: string): Promise<AssignmentBoard> =>
    api.get('/proof-assignments', { params: { academicYearId } }).then((r) => r.data),
  assign: (reviewerId: string, groups: string[]): Promise<{ assigned: number; groups: number }> =>
    api.post('/proof-assignments', { reviewerId, groups }).then((r) => r.data),
  unassign: (groups: string[]): Promise<{ unassigned: number }> =>
    api.post('/proof-assignments/unassign', { groups }).then((r) => r.data),
  mine: (academicYearId?: string): Promise<MineResponse> =>
    api.get('/proof-assignments/mine', { params: { academicYearId } }).then((r) => r.data),
  backup: (type: ProofType, academicYearId?: string): Promise<Blob> =>
    api.get('/proof-assignments/backup', { params: { type, academicYearId }, responseType: 'blob' }).then((r) => r.data),
};
