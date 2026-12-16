import api from './client';

export const reportApi = {
  getDeptReport: (params?: { year?: string; dept?: string }) =>
    api.get('/reports/department', { params }).then((r) => r.data),
  getInstituteReport: (params?: { year?: string }) =>
    api.get('/reports/institute', { params }).then((r) => r.data),
  exportReport: (params: { year?: string; dept?: string; format: 'excel' | 'json' }) =>
    api.get('/reports/export', { params, responseType: params.format === 'excel' ? 'blob' : 'json' }).then((r) => r.data),
  getCriteria: (params?: { academicYearId?: string; dept?: string }): Promise<CriteriaReport> =>
    api.get('/reports/criteria', { params }).then((r) => r.data),
  // Per-department appraisal Excel in the institute's output format. HoD omits
  // dept (own department, Tier/Eligibility hidden); dean/principal pass a dept
  // and get those columns.
  appraisalExcel: (params?: { dept?: string; academicYearId?: string }): Promise<Blob> =>
    api.get('/reports/appraisal-excel', { params, responseType: 'blob' }).then((r) => r.data),
  // Per-department quarterly review summary PDF — each faculty's snapshot +
  // the HoD's issued quarterly feedback. period = Q1..Q4 | ANNUAL.
  quarterlySummaryPdf: (params: { period: string; dept?: string; academicYearId?: string }): Promise<Blob> =>
    api.get('/reports/quarterly-summary', { params, responseType: 'blob' }).then((r) => r.data),
  // IQAC quarterly sheet: Emp ID, Name, Targets Achieved, HoD Review.
  iqacExcel: (params: { period: string; dept?: string; academicYearId?: string }): Promise<Blob> =>
    api.get('/reports/iqac-excel', { params, responseType: 'blob' }).then((r) => r.data),
  // Publications sheet: one row per publication, every IQAC field (all 2.1 types).
  publicationsExcel: (params?: { dept?: string; academicYearId?: string }): Promise<Blob> =>
    api.get('/reports/publications-excel', { params, responseType: 'blob' }).then((r) => r.data),
  // Patents / projects sheets: one row per unique title, collapsed faculty column.
  patentsExcel: (params?: { dept?: string; academicYearId?: string }): Promise<Blob> =>
    api.get('/reports/patents-excel', { params, responseType: 'blob' }).then((r) => r.data),
  projectsExcel: (params?: { dept?: string; academicYearId?: string }): Promise<Blob> =>
    api.get('/reports/projects-excel', { params, responseType: 'blob' }).then((r) => r.data),
  // Analytics dashboard aggregates (HoD = own dept, dean/principal = campus).
  // Optional from/to window counts items by their milestone date.
  analytics: (params?: { academicYearId?: string; dept?: string; from?: string; to?: string; pubStatus?: 'all' | 'published' | 'indexed' }): Promise<AnalyticsData> =>
    api.get('/reports/analytics', { params }).then((r) => r.data),
  // The same analytics numbers as a multi-sheet workbook.
  analyticsExcel: (params?: { academicYearId?: string; dept?: string; from?: string; to?: string; pubStatus?: 'all' | 'published' | 'indexed' }): Promise<Blob> =>
    api.get('/reports/analytics-excel', { params, responseType: 'blob' }).then((r) => r.data),
  // Year-wise aggregate counts (publications by category, patents, projects).
  analyticsSummaryExcel: (params?: { academicYearId?: string; dept?: string }): Promise<Blob> =>
    api.get('/reports/analytics-summary-excel', { params, responseType: 'blob' }).then((r) => r.data),
  // Drill-down: one type filtered by date window + status (items + charts).
  analyticsDetail: (params: AnalyticsDetailParams): Promise<AnalyticsDetail> =>
    api.get('/reports/analytics-detail', { params }).then((r) => r.data),
  analyticsDetailExcel: (params: AnalyticsDetailParams): Promise<Blob> =>
    api.get('/reports/analytics-detail-excel', { params, responseType: 'blob' }).then((r) => r.data),
};

export type AnalyticsDetailType = 'publications' | 'patents' | 'projects';
export interface AnalyticsDetailParams {
  type: AnalyticsDetailType;
  from?: string; to?: string; status?: string; dept?: string; academicYearId?: string;
}
export interface AnalyticsDetail {
  type: AnalyticsDetailType;
  scope: 'campus' | 'department';
  year: { id: string; label: string } | null;
  from: string | null; to: string | null; status: string;
  count: number;
  items: Record<string, any>[];
  charts: Record<string, { label: string; count: number }[] | number>;
}

export interface AnalyticsData {
  scope: 'campus' | 'department';
  year: { id: string; label: string } | null;
  totals: { faculty: number; journals: number; conferences: number; bookChapters: number; confBookChapters: number; books: number; publications: number; patents: number; projects: number };
  byDepartment: { code: string; name: string; faculty: number; publications: number; journals: number; conferences: number; patents: number; projects: number }[];
  publicationTypes: { type: string; count: number }[];
  indexBreakdown: { index: string; journals: number; conferences: number }[];
  patentStatus: { status: string; count: number }[];
  quartileBreakdown: { quartile: string; count: number }[];
  facultyList: { name: string; department: string; publications: number; patents: number; projects: number }[];
}

export interface CategoryBreakdown { total: number; [k: string]: number }
export interface ScoreBreakdown {
  cat1: CategoryBreakdown; cat2: CategoryBreakdown; cat3: CategoryBreakdown;
  cat4: CategoryBreakdown; cat5: CategoryBreakdown; selfTotal: number;
}
export interface CriteriaRow {
  submissionId: string;
  faculty: { id: string; name: string; employeeCode: string; department?: { name: string; code: string } | null };
  status: string;
  grandTotal: number | null;
  breakdown: ScoreBreakdown;
}
export interface CriteriaReport {
  year: { id: string; label: string };
  rows: CriteriaRow[];
}
