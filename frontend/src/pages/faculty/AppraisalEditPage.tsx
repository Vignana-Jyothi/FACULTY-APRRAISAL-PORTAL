import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useForm, useFieldArray, useWatch, Controller } from 'react-hook-form';
import { appraisalApi, type SharedDraftNote } from '../../api/appraisals';
import toast from 'react-hot-toast';
import { ArrowLeft, ArrowRight, Download, Plus, Send, CheckCircle, XCircle, Clock, Lock, AlertTriangle } from 'lucide-react';
import FileUpload from '../../components/FileUpload';
import { verificationApi, type ProofRow } from '../../api/verification';
import SelectWithOther from '../../components/SelectWithOther';
import { toDateInputs } from '../../utils/dateInputs';
import { useAuthStore } from '../../store/authStore';
import {
  computeScore, lectureRowScore, projectRowScore, eContentRowScore, ictRowScore,
  publicationScore, publicationClaim, INDEX_LABEL, authorCount, citationScore, bookRowScore, patentRowScore,
  sponsoredProjectRowScore, consultancyRowScore, outcomeRowScore, trainingRowScore,
  type PublicationKind, type ScoreBreakdown,
} from '../../utils/scoring';
import { withAuthorList } from '../../utils/authors';
import { AuthorListField, PublicationClaimFields } from '../../components/AuthorListField';
import { sponsoredProjectWarnings } from '../../utils/sponsoredProjects';
import { patentWarnings } from '../../utils/patents';
import { citationWarnings } from '../../utils/citations';
import { titleKey } from '../../utils/titleKey';
import { publicationMandatoryMissing, patentMandatoryMissing } from '../../utils/mandatoryFields';

const STEPS = ['Leave & Info', 'Teaching (Cat 1)', 'Research (Cat 2)', 'Development (Cat 3)', 'Governance (Cat 4)', 'Supplementary (Cat 5)', 'Preview & Submit'];

// Listed choices for every dropdown that also offers "Other". SelectWithOther
// appends "Other" itself and stores whatever the faculty types in the same
// field (no schema field added). None of these fields feed a score.
const NOVEL_PEDAGOGY_OPTIONS = [
  'Flipped Classroom', 'Project-Based Learning', 'Problem-Based Learning', 'Case Study / Case-Based',
  'Collaborative / Team-Based Learning', 'Active Learning (Think-Pair-Share)', 'Gamification',
  'Blended Learning', 'Experiential / Hands-on', 'Peer Learning',
];
const ECONTENT_NATURES = ['Video', 'Audio', 'PPT'];
// 2.1 author position is now First / Second / Other (single-pick). The
// Corresponding / Supervisor tags are a separate multi-select (authorRoles).
const AUTHOR_POSITIONS = ['First', 'Second'];
const AUTHOR_ROLES = [{ v: 'CORRESPONDING', l: 'Corresponding' }, { v: 'SUPERVISOR', l: 'Supervisor' }];
// 2.1 index values in dropdown order; labels come from INDEX_LABEL.
const INDEX_OPTIONS = ['WOS', 'SCOPUS', 'ESCI', 'ICI', 'NONE'];
const IMPACT_FACTOR_SOURCES = ['Clarivate Analytics (JCR)', 'Scopus / SCImago (SJR / CiteScore)', 'Google Scholar'];
const RESOURCE_PROGRAM_TYPES = ['FDP', 'Conference', 'Workshop', 'Guest Lecture', 'Webinar'];
const TRAINING_TYPES = ['FDP', 'STTP', 'ATAL FDP', 'Training Programme', 'NPTEL Course', 'Workshop', 'Certification / Online Course', 'Orientation / Refresher'];
const ORGANISED_PROGRAM_TYPES = ['Seminar', 'Conference', 'Workshop', 'Training Programme', 'FDP', 'Symposium'];
const EDITORIAL_NATURES =['Editorial Board', 'Review Committee', 'Org Committee', 'Reviewer'];
// 1.1 Year/Sem — the four B.Tech years, two semesters each.
const YEAR_SEM_OPTIONS = ['I-I', 'I-II', 'II-I', 'II-II', 'III-I', 'III-II', 'IV-I', 'IV-II'];
const ICT_PLATFORMS = ['Google Classroom', 'Moodle', 'MS Teams'];
const ICT_USES = ['Assignments', 'Quizzes', 'Recorded Lectures', 'Discussion Forums'];
// 2.1-A journal lifecycle. Submitted/Accepted record the status only; Published
// reveals the bibliographic detail; Indexed adds the index + its proof.
const JOURNAL_STATUS_OPTIONS: { v: string; l: string }[] = [
  { v: 'SUBMITTED', l: 'Submitted' },
  { v: 'ACCEPTED', l: 'Accepted' },
  { v: 'PUBLISHED', l: 'Published' },
  { v: 'INDEXED', l: 'Indexed' },
];
// 2.1-B conferences add Presented; the scoring / reveal rules are the same as
// journals (Published or Indexed reveals detail and scores; the rest stop).
const CONFERENCE_STATUS_OPTIONS: { v: string; l: string }[] = [
  { v: 'SUBMITTED', l: 'Submitted' },
  { v: 'ACCEPTED', l: 'Accepted' },
  { v: 'PRESENTED', l: 'Presented' },
  { v: 'PUBLISHED', l: 'Published' },
  { v: 'INDEXED', l: 'Indexed' },
];

// Per-entry working under a row, from the same helper the engines score with.
function RowNote({ r }: { r: { score: number; reason: string } }) {
  return (
    <div className={`col-span-full text-xs ${r.score ? 'text-ink-muted' : 'text-amber-700'}`}>
      {r.reason} → <span className="font-medium">{r.score}</span>
    </div>
  );
}

// A row is only saved if the faculty actually filled its free-text identifier
// (an alphanumeric char) — this drops the empty "Add Row" placeholders and their
// dropdown defaults so an untouched section persists nothing and scores 0.
// Stringify the stored ugcCareListed boolean so the Yes/No select preselects
// ('' | 'true' | 'false'). cleanRow coerces it back to a boolean on save.
function withUgcStr(rows: any[] | undefined): any[] {
  return (rows ?? []).map((r) => ({
    ...r,
    ugcCareListed: r?.ugcCareListed === true ? 'true' : r?.ugcCareListed === false ? 'false' : '',
  }));
}

// Mirrors the backend guard in appraisalController.dropBlankRows.
const ROW_CONTENT_FIELDS: Record<string, string[]> = {
  cat1Courses: ['courseName'],
  cat1EContent: ['contentName', 'courseName'],
  cat1ICT: ['courseName'],
  cat2Journals: ['title', 'journalName'],
  cat2Conferences: ['title', 'conferenceName'],
  cat2ConfBookChapters: ['title', 'conferenceName'],
  cat2Books: ['title'],
  cat2BookChapters: ['title'],
  cat2Patents: ['title'],
  cat2Projects: ['title', 'fundingAgency'],
  cat2Consultancy: ['name', 'agency'],
  cat2Guidance: ['studentName', 'thesisTitle'],
  cat2ResearchGroups: ['groupName'],
  cat2Linkages: ['instituteName'],
  cat2Startups: ['groupName'],
  cat2IndustryLinkages: ['industryName'],
  cat3Organised: ['title'],
  cat3ConferencesAttended: ['paperTitle', 'conferenceName'],
  cat3ResourcePerson: ['programName', 'topic'],
  cat3Editorial: ['orgOrJournal'],
  cat3Training: ['name'],
  cat3IntlTravel: ['purpose', 'placeOrUniv'],
  cat4AdminResp: ['responsibility'],
  cat4StudentAct: ['activityName'],
  cat5Memberships: ['association'],
  cat5Awards: ['awardType', 'organization'],
  cat5Differentiators: ['name'],
  cat5Internships: ['industryOrInst'],
};
// Fields shown in a collapsed row's one-line summary, per field-array name.
const ROW_SUMMARY_FIELDS: Record<string, string[]> = {
  cat1Courses: ['courseName', 'section', 'level'],
  cat1CourseResults: ['courseName', 'section', 'courseStatus'],
  cat1Projects: ['course', 'projectType', 'count'],
  cat1EContent: ['contentName', 'nature'],
  cat1ICT: ['courseName', 'platform'],
  cat2Journals: ['title', 'journalName', 'status'],
  cat2Conferences: ['title', 'conferenceName', 'status'],
  cat2ConfBookChapters: ['title', 'conferenceName'],
  cat2Books: ['title', 'publisher'],
  cat2BookChapters: ['title', 'publisher'],
  cat2Patents: ['title', 'status'],
  cat2Projects: ['title', 'fundingAgency', 'status'],
  cat2Consultancy: ['name', 'agency', 'amountLakhs'],
  cat2Guidance: ['studentName', 'thesisTitle', 'isGuide'],
  cat2ResearchGroups: ['groupName'],
  cat2Linkages: ['instituteName'],
  cat2IndustryLinkages: ['industryName'],
  cat2Startups: ['groupName', 'activity'],
  cat3Organised: ['title', 'programType', 'scope', 'period'],
  cat3ConferencesAttended: ['paperTitle', 'conferenceName'],
  cat3ResourcePerson: ['programName', 'topic'],
  cat3Editorial: ['orgOrJournal', 'natureOfContrib'],
  cat3Training: ['name', 'trainingType', 'durationDays'],
  cat3IntlTravel: ['purpose', 'placeOrUniv'],
  cat4AdminResp: ['responsibility', 'level'],
  cat4StudentAct: ['activityName'],
  cat5Memberships: ['association'],
  cat5Awards: ['awardType', 'organization'],
  cat5Differentiators: ['name', 'role'],
  cat5Internships: ['industryOrInst', 'studentBatch'],
};
// '' when every summary field is empty.
function rowSummary(arrayName: string, row: any): string {
  const fields = ROW_SUMMARY_FIELDS[arrayName] ?? [];
  const parts = fields
    .filter((f) => f !== 'isGuide')
    .map((f) => (row?.[f] == null ? '' : String(row[f]).trim()));
  if (!parts.some(Boolean)) return '';
  return fields
    .map((f) => (f === 'isGuide' ? (row?.isGuide ? 'Supervisor' : 'Co-Supervisor') : (row?.[f] == null ? '' : String(row[f]).trim())))
    .filter(Boolean)
    .join(' · ');
}

// Collapsed: one-line summary + Edit. Open: the row's fields + Done/Remove.
// `forced` rows (read-only/frozen views only) cannot be collapsed. Newly-added rows open via open-state; flagged rows show "• incomplete" but stay collapsed.
function CollapsibleRow({ summary, flagged, open, forced, onToggle, onRemove, children }: {
  summary: string; flagged?: boolean; open: boolean; forced: boolean; onToggle: () => void; onRemove: () => void; children: React.ReactNode;
}) {
  if (!open) {
    return (
      <div className="border border-surface-border rounded p-3 mb-2 flex items-center justify-between gap-3">
        <div className="flex-1 text-sm text-ink-secondary truncate min-w-0">{summary || <span className="text-ink-muted">New row — click Edit to fill</span>}{flagged && <span className="text-amber-600 text-xs ml-2">• incomplete</span>}</div>
        <button type="button" onClick={onToggle} className="text-primary-600 hover:text-primary-700 text-xs shrink-0">Edit</button>
      </div>
    );
  }
  return (
    <div className="border border-surface-border rounded p-3 mb-2">
      {children}
      <div className="flex items-center gap-4 mt-2">
        {!forced && <button type="button" onClick={onToggle} className="text-primary-600 hover:text-primary-700 text-xs">Done</button>}
        <button type="button" onClick={onRemove} className="text-red-400 text-xs">Remove</button>
      </div>
    </div>
  );
}

const hasText = (row: any, fields: string[]) =>
  fields.some((f) => typeof row?.[f] === 'string' && /[a-z0-9]/i.test(row[f]));

// A row with an uploaded proof/evidence file is real even before its identifier
// text is typed — keep it so the faculty's upload is never stripped on save
// (must match backend utils/blankRows.rowHasProof).
const PROOF_FIELDS = ['proofFile', 'evidenceFile', 'indexProofFile'];
const hasProof = (row: any) =>
  PROOF_FIELDS.some((f) => typeof row?.[f] === 'string' && row[f].trim().length > 0);

// ─── Period from start + end dates ───────────────────────────────────────
// Wherever the form asks for a "period", the faculty pick a start and an end
// date and the period text (and, for training, the day count) is computed for
// them. Inclusive day count.
export function periodDays(s?: string | null, e?: string | null): number | null {
  if (!s || !e) return null;
  const sd = new Date(s).getTime();
  const ed = new Date(e).getTime();
  if (!Number.isFinite(sd) || !Number.isFinite(ed) || ed < sd) return null;
  return Math.round((ed - sd) / 86400000) + 1;
}
export function periodLabel(s?: string | null, e?: string | null): string {
  const days = periodDays(s, e);
  if (days == null) return '';
  const fmt = (x: string) => new Date(x).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  let dur: string;
  if (days >= 28) { const m = Math.round((days / 30.44) * 10) / 10; dur = `${m} month${m === 1 ? '' : 's'}`; }
  else { dur = `${days} day${days === 1 ? '' : 's'}`; }
  return `${fmt(s!)} – ${fmt(e!)} (${dur})`;
}

// Remove blank auto-rows from a categories payload (returns a shallow copy).
function stripBlankRows(categories: any): any {
  const out = { ...categories };
  for (const [key, fields] of Object.entries(ROW_CONTENT_FIELDS)) {
    if (Array.isArray(out[key])) out[key] = out[key].filter((r: any) => hasText(r, fields) || hasProof(r));
  }
  // Projects have no free-text field — keep only rows with a positive count.
  if (Array.isArray(out.cat1Projects)) out.cat1Projects = out.cat1Projects.filter((p: any) => Number(p?.count) > 0);
  // Drop transient UI-only keys (the period pickers' _startDate/_endDate) so
  // they never reach the backend, which would reject unknown columns. Only the
  // computed period text (and day count) persist.
  for (const k of Object.keys(out)) {
    if (!Array.isArray(out[k])) continue;
    out[k] = out[k].map((r: any) => {
      if (!r || typeof r !== 'object') return r;
      const c: any = {};
      for (const f of Object.keys(r)) if (!f.startsWith('_')) c[f] = r[f];
      return c;
    });
  }
  return out;
}

// Small inline live-score badge shown beside a subsection heading / category
// header. Purely presentational — value/max are pre-computed by the caller
// from the shared `computeScore` breakdown. Only the DISPLAYED value is
// rounded (float artifacts like 15.700000000000001 → 15.7); the underlying
// `live` value used for logic is never mutated.
const ScoreBadge = ({ value, max }: { value: number; max: number }) => {
  // Marks are always shown to two decimals (float artifacts like
  // 15.700000000000001 → 15.70). The underlying value is never mutated.
  const shown = (Number.isFinite(value) ? value : 0).toFixed(2);
  return (
    <span
      aria-label={`score ${shown} of ${max}`}
      className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-surface-muted text-primary-700 whitespace-nowrap"
    >
      {shown} / {max}
    </span>
  );
};

export default function AppraisalEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const currentUser = useAuthStore((s) => s.user);
  const [step, setStep] = useState(0);
  const [submission, setSubmission] = useState<any>(null);
  const [hodNote, setHodNote] = useState<SharedDraftNote | null>(null);
  const [saving, setSaving] = useState(false);
  // Set when a save is rejected because the department's review week froze the
  // draft (HTTP 423). Shown as a banner; it clears on the next successful save.
  const [frozen, setFrozen] = useState<string | null>(null);
  const [score, setScore] = useState<any>(null);
  const [scoreLoading, setScoreLoading] = useState(false);
  // Each proof's verification state, keyed by its URL, so the status sits next
  // to the field it belongs to. The department checks proofs on the draft
  // during the year (owner decision 2026-09-19).
  const [proofStatus, setProofStatus] = useState<Map<string, ProofRow>>(new Map());
  const loadProofStatus = () => {
    if (!id) return;
    verificationApi.listProofs(id)
      .then((d) => setProofStatus(new Map(d.proofs.map((p) => [p.url, p]))))
      .catch(() => { /* statuses are a convenience; the form works without them */ });
  };

  const { register, control, reset, getValues, setValue } = useForm({
    defaultValues: {
      clLeaves: 0, elLeaves: 0, hplLeaves: 0, odLeaves: 0, otherLeaves: '', higherQualAcquired: '',
      cat1Courses: [] as any[], cat1CourseResults: [] as any[], cat1Projects: [] as any[], cat1EContent: [] as any[], cat1ICT: [] as any[],
      cat2Journals: [] as any[], cat2Conferences: [] as any[], cat2ConfBookChapters: [] as any[], cat2BookChapters: [] as any[],
      cat2Books: [] as any[], cat2Citations: { totalPubsTillDate: 0, pubsWithCitations: 0, totalCitations: 0, hIndexGoogle: 0, hIndexScopus: 0, hIndexWos: 0 },
      cat2Patents: [] as any[], cat2Projects: [] as any[], cat2Consultancy: [] as any[],
      cat2Guidance: [] as any[], cat2ResearchGroups: [] as any[], cat2Linkages: [] as any[], cat2Startups: [] as any[], cat2IndustryLinkages: [] as any[],
      cat3AdvQual: { registeredForPhD: false, clearedPrePhD: false, thesisSubmitted: false, awarded: false, postDoc: false, pgDegree: false, pgDiploma: false },
      cat3Organised: [] as any[], cat3ConferencesAttended: [] as any[], cat3ResourcePerson: [] as any[], cat3Editorial: [] as any[],
      cat3Training: [] as any[], cat3IntlTravel: [] as any[],
      cat4AdminResp: [] as any[], cat4StudentAct: [] as any[],
      cat5Memberships: [] as any[], cat5Awards: [] as any[], cat5Differentiators: [] as any[], cat5Internships: [] as any[],
    },
  });

  // Live per-subsection scoring — recomputed from in-memory form values on
  // every change, no save/recompute round-trip needed. Blank auto-added rows
  // are stripped first (same helper used before save) so an untouched section
  // never shows a misleading non-zero badge.
  const watchedValues = useWatch({ control });
  const live: ScoreBreakdown = useMemo(
    () => computeScore(stripBlankRows(watchedValues)),
    [watchedValues],
  );

  // 3.1 Status of Ph.D. — a single controlled select whose value is DERIVED
  // from the underlying booleans (scoring reads the booleans, so they must
  // keep being written). Priority order for display when multiple are true:
  // postDoc > awarded > thesisSubmitted > pgDegree > pgDiploma > clearedPrePhD > registeredForPhD.
  const advQualKeys = ['registeredForPhD', 'clearedPrePhD', 'thesisSubmitted', 'awarded', 'postDoc', 'pgDegree', 'pgDiploma'] as const;
  const advQualLive = (watchedValues as any)?.cat3AdvQual ?? {};
  const phdStatus: string = advQualLive.postDoc ? 'postDoc'
    : advQualLive.awarded ? 'awarded'
    : advQualLive.thesisSubmitted ? 'thesisSubmitted'
    : advQualLive.pgDegree ? 'pgDegree'
    : advQualLive.pgDiploma ? 'pgDiploma'
    : advQualLive.clearedPrePhD ? 'clearedPrePhD'
    : advQualLive.registeredForPhD ? 'registeredForPhD'
    : 'none';
  const setPhdStatus = (val: string) => {
    for (const k of advQualKeys) setValue(`cat3AdvQual.${k}` as any, k === val, { shouldDirty: true });
  };

  const courses = useFieldArray({ control, name: 'cat1Courses' });
  const courseResults = useFieldArray({ control, name: 'cat1CourseResults' });
  const projects = useFieldArray({ control, name: 'cat1Projects' });
  const eContent = useFieldArray({ control, name: 'cat1EContent' });
  const ict = useFieldArray({ control, name: 'cat1ICT' });
  const journals = useFieldArray({ control, name: 'cat2Journals' });
  const conferences = useFieldArray({ control, name: 'cat2Conferences' });
  const confBookChapters = useFieldArray({ control, name: 'cat2ConfBookChapters' });
  const bookChapters = useFieldArray({ control, name: 'cat2BookChapters' });
  const books = useFieldArray({ control, name: 'cat2Books' });
  const patents = useFieldArray({ control, name: 'cat2Patents' });
  const cat2Proj = useFieldArray({ control, name: 'cat2Projects' });
  const consultancy = useFieldArray({ control, name: 'cat2Consultancy' });
  const guidance = useFieldArray({ control, name: 'cat2Guidance' });
  const researchGroups = useFieldArray({ control, name: 'cat2ResearchGroups' });
  const linkages = useFieldArray({ control, name: 'cat2Linkages' });
  const startups = useFieldArray({ control, name: 'cat2Startups' });
  const industryLinkages = useFieldArray({ control, name: 'cat2IndustryLinkages' });
  const organised = useFieldArray({ control, name: 'cat3Organised' });
  const conferencesAttended = useFieldArray({ control, name: 'cat3ConferencesAttended' });
  const resourcePerson = useFieldArray({ control, name: 'cat3ResourcePerson' });
  const editorial = useFieldArray({ control, name: 'cat3Editorial' });
  const training = useFieldArray({ control, name: 'cat3Training' });
  const intlTravel = useFieldArray({ control, name: 'cat3IntlTravel' });
  const adminResp = useFieldArray({ control, name: 'cat4AdminResp' });
  const studentAct = useFieldArray({ control, name: 'cat4StudentAct' });
  const memberships = useFieldArray({ control, name: 'cat5Memberships' });
  const awards = useFieldArray({ control, name: 'cat5Awards' });
  const differentiators = useFieldArray({ control, name: 'cat5Differentiators' });
  const internships = useFieldArray({ control, name: 'cat5Internships' });
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());

  // False until the draft is in the form. A save before then would PUT the
  // empty defaults and wipe every section of the draft.
  const loadedRef = useRef(false);

  const [claimants, setClaimants] = useState<Record<string, string>>({});
  useEffect(() => {
    appraisalApi.claimants()
      .then((r) => setClaimants(Object.fromEntries(r.claims.map((c) => [c.titleKey, c.name]))))
      .catch(() => setClaimants({}));
  }, []);

  useEffect(() => {
    appraisalApi.get(id!).then((sub) => {
      setSubmission(sub);
      reset({
        clLeaves: sub.clLeaves ?? 0,
        elLeaves: sub.elLeaves ?? 0,
        hplLeaves: sub.hplLeaves ?? 0,
        odLeaves: sub.odLeaves ?? 0,
        otherLeaves: sub.otherLeaves ?? '',
        higherQualAcquired: sub.higherQualAcquired ?? '',
        cat1Courses: sub.cat1Courses ?? [],
        cat1CourseResults: sub.cat1CourseResults ?? [],
        cat1Projects: sub.cat1Projects ?? [],
        cat1EContent: sub.cat1EContent ?? [],
        cat1ICT: sub.cat1ICT ?? [],
        // Date boxes need YYYY-MM-DD; the API sends timestamps (see toDateInputs).
        // 2.1 rows also get an author list, seeded from older free-text authors.
        cat2Journals: withUgcStr(withAuthorList(toDateInputs(sub.cat2Journals))),
        cat2Conferences: withUgcStr(withAuthorList(toDateInputs(sub.cat2Conferences))),
        cat2ConfBookChapters: withAuthorList(toDateInputs(sub.cat2ConfBookChapters)),
        cat2BookChapters: sub.cat2BookChapters ?? [],
        cat2Books: sub.cat2Books ?? [],
        cat2Citations: sub.cat2Citations ?? { totalPubsTillDate: 0, pubsWithCitations: 0, totalCitations: 0, hIndexGoogle: 0, hIndexScopus: 0, hIndexWos: 0 },
        cat2Patents: toDateInputs(sub.cat2Patents),
        cat2Projects: toDateInputs(sub.cat2Projects),
        cat2Consultancy: sub.cat2Consultancy ?? [],
        cat2Guidance: sub.cat2Guidance ?? [],
        cat2ResearchGroups: sub.cat2ResearchGroups ?? [],
        cat2Linkages: sub.cat2Linkages ?? [],
        cat2Startups: sub.cat2Startups ?? [],
        cat2IndustryLinkages: sub.cat2IndustryLinkages ?? [],
        cat3AdvQual: sub.cat3AdvQual ?? { registeredForPhD: false, clearedPrePhD: false, thesisSubmitted: false, awarded: false, postDoc: false, pgDegree: false, pgDiploma: false },
        cat3Organised: sub.cat3Organised ?? [],
        cat3ConferencesAttended: sub.cat3ConferencesAttended ?? [],
        cat3ResourcePerson: sub.cat3ResourcePerson ?? [],
        cat3Editorial: sub.cat3Editorial ?? [],
        cat3Training: sub.cat3Training ?? [],
        cat3IntlTravel: sub.cat3IntlTravel ?? [],
        cat4AdminResp: sub.cat4AdminResp ?? [],
        cat4StudentAct: sub.cat4StudentAct ?? [],
        cat5Memberships: sub.cat5Memberships ?? [],
        cat5Awards: sub.cat5Awards ?? [],
        cat5Differentiators: sub.cat5Differentiators ?? [],
        cat5Internships: sub.cat5Internships ?? [],
      });
      loadedRef.current = true;
    }).catch(() => toast.error('Failed to load submission'));
  }, [id]);

  // Recursive NaN scrubber — number inputs left blank produce NaN. Replace with 0.
  const deNan = (v: any): any => {
    if (Array.isArray(v)) return v.map(deNan);
    if (v && typeof v === 'object') {
      const out: any = {};
      for (const k of Object.keys(v)) out[k] = deNan(v[k]);
      return out;
    }
    if (typeof v === 'number' && Number.isNaN(v)) return 0;
    return v;
  };

  // Serialize saves — prevent overlapping requests racing.
  const saveLock = useRef<Promise<void>>(Promise.resolve());

  const saveData = async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent ?? false;
    if (!loadedRef.current) {
      if (silent) return;
      toast.error('Still loading your draft — try again in a moment');
      throw Object.assign(new Error('not loaded'), { shown: true });
    }
    // Wait for previous save to finish before starting next.
    const prev = saveLock.current;
    let release: () => void = () => {};
    saveLock.current = new Promise<void>((res) => { release = res; });
    try {
      await prev;
      if (!silent) setSaving(true);
      const values = deNan(getValues());
      const { clLeaves, elLeaves, hplLeaves, odLeaves, otherLeaves, higherQualAcquired, ...categories } = values;
      await appraisalApi.update(id!, {
        leaveData: { clLeaves, elLeaves, hplLeaves, odLeaves, otherLeaves, higherQualAcquired },
        categories: stripBlankRows(categories),
      });
      if (!silent) toast.success('Saved');
      setFrozen(null);
    } catch (e: any) {
      // Review-week freeze: the department's window has locked the draft. Show a
      // persistent banner (even on a silent autosave) so the faculty knows why.
      if (e?.response?.status === 423) {
        const msg = e.response.data?.error ?? 'Your appraisal is locked for the review week.';
        setFrozen(msg);
        if (!silent) toast.error(msg);
        throw e;
      }
      // Only show toast for manual saves; silent autosave errors logged to console.
      if (!silent && !e?.shown) toast.error(e?.response?.data?.error ?? 'Save failed');
      else console.warn('Autosave failed', e);
      throw e;
    } finally {
      if (!silent) setSaving(false);
      release();
    }
  };

  // goToStep: autosave then switch. Awaits previous save via saveLock.
  // The HoD's shared note, if they chose to share one. null otherwise.
  useEffect(() => {
    if (!id) return;
    appraisalApi.getSharedNote(id).then(setHodNote).catch(() => setHodNote(null));
  }, [id]);

  // Skip autosave when submission is read-only (backend will reject anyway).
  const goToStep = async (next: number) => {
    if (next === step) return;
    if (!readOnly) {
      try {
        await saveData({ silent: true });
      } catch {
        return; // Stay on current step; user can fix.
      }
    }
    setStep(next);
  };

  const submitAppraisal = async () => {
    // Missing mandatory fields are already shown in red inline on the form
    // (mandatoryBlock). No submit-time confirm popup — owner decision 2026-12-16.
    try {
      await saveData();
    } catch {
      return; // the save failure is already on screen; do not submit
    }
    try {
      await appraisalApi.submit(id!);
      toast.success('Submitted successfully!');
      navigate('/dashboard');
    } catch (e: any) {
      toast.error(e.response?.data?.error ?? 'Submit failed');
    }
  };

  const fmt = (n: number) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : n);

  const downloadDraftPdf = async () => {
    try {
      const blob = await appraisalApi.downloadPdf(id!);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'appraisal-draft.pdf';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('PDF download failed');
    }
  };

  const loadScore = async () => {
    setScoreLoading(true);
    try {
      if (!readOnly) await saveData({ silent: true });
      const s = await appraisalApi.getScore(id!);
      setScore(s);
    } catch {
      toast.error('Failed to compute score');
    } finally {
      setScoreLoading(false);
    }
  };

  useEffect(() => {
    loadProofStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, step]);

  useEffect(() => {
    if (step === 6 && id) loadScore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, id]);

  // Read-only when not a draft, OR when the viewer is not the owner
  // (HoD/Reviewer/Admin see the full form but can never edit it).
  const isOwner = !!submission && submission.userId === currentUser?.id;
  const readOnly = !!submission && (submission.status !== 'DRAFT' || !isOwner);

  // The draft carries across the whole year; submitting opens when the Q4
  // review window ends (else the academic year). The server enforces it too.
  const opensAt: Date | null = submission?.submitOpensAt ? new Date(submission.submitOpensAt) : null;
  const submitLocked = !!opensAt && Date.now() < opensAt.getTime();
  const opensAtLabel = opensAt
    ? opensAt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : '';
  const rejectedProofs = [...proofStatus.values()].filter((p) => p.status === 'REJECTED');
  const needsMoreProofs = [...proofStatus.values()].filter((p) => p.status === 'NEEDS_MORE');

  const inputCls = "w-full border border-surface-border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500";
  const labelCls = "block text-xs font-medium text-ink-secondary mb-1";

  // Numeric field that refuses a value outside its range. HTML min/max only
  // guard the spinner arrows, so a faculty could still type 150 into a 0–100
  // box or 9 into a "feedback out of 5" box and have it scored (attendance and
  // pass % are capped in the engine, but feedback and raw counts are not). This
  // clamps every keystroke: an over-max value snaps to max, a below-min to min,
  // and an integer field drops any fraction — so an out-of-range figure can
  // never be entered, let alone stored. Returns props to spread on the input.
  const numField = (
    name: string,
    opts: { min?: number; max?: number; integer?: boolean; step?: number | string } = {},
  ) => {
    const { min, max, integer, step } = opts;
    const reg = register(name as any, { valueAsNumber: true });
    return {
      ...reg,
      type: 'number' as const,
      ...(min != null ? { min } : {}),
      ...(max != null ? { max } : {}),
      ...(step != null ? { step } : integer ? { step: 1 } : {}),
      onChange: (e: ChangeEvent<HTMLInputElement>) => {
        const raw = e.target.value;
        if (raw !== '' && Number.isFinite(Number(raw))) {
          let n = Number(raw);
          if (integer) n = Math.trunc(n);
          if (min != null && n < min) n = min;
          if (max != null && n > max) n = max;
          if (String(n) !== raw) e.target.value = String(n);
        }
        return reg.onChange(e);
      },
    };
  };

  // Proof-file upload cell bound to a react-hook-form field path
  const proofField = (name: string, label = 'Proof') => (
    <div>
      <label className={labelCls}>{label}</label>
      <Controller
        control={control}
        name={name as any}
        render={({ field }) => (
          <>
            <FileUpload value={field.value} onChange={field.onChange} readOnly={readOnly} />
            <ProofStatusNote row={field.value ? proofStatus.get(String(field.value).trim()) : undefined} />
          </>
        )}
      />
    </div>
  );

  // Dropdown whose "Other" opens a text box, bound to a form field path.
  const selectOther = (
    name: string, options: readonly string[], placeholder?: string, otherPlaceholder?: string,
    onPicked?: (value: string) => void,
  ) => (
    <Controller
      control={control}
      name={name as any}
      render={({ field }) => (
        <SelectWithOther
          value={field.value}
          onChange={(v) => { field.onChange(v); onPicked?.(v); }}
          options={options}
          placeholder={placeholder}
          otherPlaceholder={otherPlaceholder}
          className={inputCls}
        />
      )}
    />
  );

  // 2.1 author position + role. Position (First / Second / Other) is single-pick
  // in authorPosition; the Corresponding / Supervisor tags are a separate
  // multi-select stored in the authorRoles string[] (empty = none).
  const authorPositionBlock = (base: string, row: any) => {
    const roles: string[] = Array.isArray(row?.authorRoles) ? row.authorRoles : [];
    const toggle = (v: string, on: boolean) => {
      const next = on ? [...new Set([...roles, v])] : roles.filter((r) => r !== v);
      setValue(`${base}.authorRoles` as any, next, { shouldDirty: true });
    };
    return (
      <>
        <div>
          <label className={labelCls}>Author Position (First / Second / Other)</label>
          {selectOther(`${base}.authorPosition`, AUTHOR_POSITIONS, 'Select…', 'Specify position')}
        </div>
        <div>
          <label className={labelCls}>Author Role (optional — pick any)</label>
          <div className="flex items-center gap-4 pt-2">
            {AUTHOR_ROLES.map((o) => (
              <label key={o.v} className="flex items-center gap-1.5 text-xs text-ink-secondary">
                <input type="checkbox" checked={roles.includes(o.v)} onChange={(e) => toggle(o.v, e.target.checked)} />
                {o.l}
              </label>
            ))}
          </div>
        </div>
      </>
    );
  };

  // Multi-select of novel pedagogy methods, stored comma-joined in one string
  // field (no schema change). Any selection sets the paired "used" flag; it
  // clears when nothing is left selected. Free-text "Other" methods are kept as
  // the parts not matching a listed option.
  const pedagogyField = (name: string, usedName: string) => (
    <Controller
      control={control}
      name={name as any}
      render={({ field }) => {
        const parts = String(field.value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        const selected = new Set(parts.filter((p) => NOVEL_PEDAGOGY_OPTIONS.includes(p)));
        const other = parts.filter((p) => !NOVEL_PEDAGOGY_OPTIONS.includes(p)).join(', ');
        const commit = (sel: Set<string>, otherText: string) => {
          const list = NOVEL_PEDAGOGY_OPTIONS.filter((o) => sel.has(o));
          if (otherText.trim()) list.push(otherText.trim());
          const joined = list.join(', ');
          field.onChange(joined);
          setValue(usedName as any, joined.length > 0, { shouldDirty: true });
        };
        return (
          <div className="space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1">
              {NOVEL_PEDAGOGY_OPTIONS.map((o) => (
                <label key={o} className="flex items-center gap-1.5 text-xs text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={selected.has(o)}
                    onChange={(e) => { const s = new Set(selected); e.target.checked ? s.add(o) : s.delete(o); commit(s, other); }}
                  />
                  {o}
                </label>
              ))}
            </div>
            <input
              className={inputCls}
              placeholder="Other method(s), comma-separated"
              value={other}
              onChange={(e) => commit(selected, e.target.value)}
            />
          </div>
        );
      }}
    />
  );

  // Start + end date pickers that auto-fill a row's "period" text (and, when
  // given, a day-count field). The dates live in transient _startDate/_endDate
  // keys that stripBlankRows removes before save — only the computed values
  // persist, so no schema change. On reload the pickers start empty but the
  // computed period text is shown (read-only below).
  const periodDates = (prefix: string, outField: string, daysField?: string) => {
    const recompute = () => {
      const s = getValues(`${prefix}._startDate` as any) as string | undefined;
      const e = getValues(`${prefix}._endDate` as any) as string | undefined;
      setValue(`${prefix}.${outField}` as any, periodLabel(s, e) as any, { shouldDirty: true });
      if (daysField) setValue(`${prefix}.${daysField}` as any, (periodDays(s, e) ?? 0) as any, { shouldDirty: true });
    };
    return (
      <>
        <div>
          <label className={labelCls}>Start Date</label>
          <input type="date" readOnly={readOnly} {...register(`${prefix}._startDate` as any, { onChange: recompute })} className={inputCls} />
        </div>
        <div>
          <label className={labelCls}>End Date</label>
          <input type="date" readOnly={readOnly} {...register(`${prefix}._endDate` as any, { onChange: recompute })} className={inputCls} />
        </div>
        <div>
          <label className={labelCls}>Period (auto)</label>
          <input readOnly {...register(`${prefix}.${outField}` as any)} className={`${inputCls} bg-surface-muted`} placeholder="set the dates" />
        </div>
      </>
    );
  };

  // 2.1 controls shared by journals (A), conference proceedings (B) and
  // conference book chapters (C).
  const indexSelect = (name: string, allowNone = true) => (
    <select {...register(name as any)} className={inputCls}>
      {/* 2.1-A/B reveal this only under "Indexed" status, so "Not indexed" is
          not a valid choice there — a disabled prompt stands in for it and the
          faculty must pick a real index. 2.1-C (allowNone) keeps NONE. */}
      {!allowNone && <option value="NONE" disabled>Select index…</option>}
      {INDEX_OPTIONS.filter((v) => allowNone || v !== 'NONE').map((v) => (
        <option key={v} value={v}>{INDEX_LABEL[v]}</option>
      ))}
    </select>
  );
  const quartileSelect = (name: string) => (
    <select {...register(name as any)} className={inputCls}>
      <option value="">N/A</option>
      {['Q1', 'Q2', 'Q3', 'Q4'].map((q) => <option key={q} value={q}>{q}</option>)}
    </select>
  );
  // IQAC publication-report selects. scope = Level of Circulation; ugcCareListed
  // is a Yes/No held as the string '' | 'true' | 'false' (cleanRow coerces it to
  // a boolean on save; the loader stringifies the stored boolean — see withUgcStr).
  const circulationSelect = (name: string) => (
    <select {...register(name as any)} className={inputCls}>
      <option value="">Select…</option>
      <option value="NATIONAL">National</option>
      <option value="INTERNATIONAL">International</option>
    </select>
  );
  // Per-row 2.1 working, from the same helper the engines score with: the
  // authorship claim first, then the index rule.
  const publicationLine = (kind: PublicationKind, row: any) => {
    const ix = row?.indexed ?? 'NONE';
    const { score } = publicationScore(kind, row);
    const claim = publicationClaim(row);
    const n = authorCount(row);
    const reason = !claim.ok
      ? claim.reason
      : score
        ? `Indexed in ${INDEX_LABEL[ix] ?? ix}`
        : kind === 'journal' && (ix === 'ESCI' || ix === 'ICI')
          ? `${ix} journals score 0 — only SCI / SCIE / WoS or Scopus journals score`
          : 'Not indexed';
    return (
      <div className={`mt-2 text-xs ${score ? 'text-ink-muted' : 'text-amber-700'}`}>
        {n ? `${n} author${n === 1 ? '' : 's'} · ` : ''}{reason} → <span className="font-medium">{score}</span>
      </div>
    );
  };

  // Red "required" line for the conditional-mandatory fields. Alert only — it
  // never blocks saving; submit raises a confirm listing the same fields.
  const mandatoryBlock = (missing: string[]) =>
    missing.length ? (
      <div className="mt-1 text-xs font-medium text-red-600">
        Required before submitting: {missing.join(', ')}
      </div>
    ) : null;

  // 2.1 author list + campus/claim questions for one row (`base` is its form
  // path, e.g. "cat2Journals.0"). Writes the list, the campus answer and
  // whether the owner claims it; the legacy `authors` text follows the list.
  const claimantFor = (title: any) => { const k = titleKey(title); return k ? (claimants[k] ?? null) : null; };
  const authorBlock = (base: string, row: any) => {
    const authors: string[] = Array.isArray(row?.authorList) ? row.authorList : [];
    const set = (field: string, value: unknown) => setValue(`${base}.${field}` as any, value as any, { shouldDirty: true });
    return (
      <div className="col-span-2 space-y-2">
        <div>
          <label className={labelCls}>List of Authors (in the order printed)</label>
          <AuthorListField
            authors={authors}
            readOnly={readOnly}
            inputCls={inputCls}
            onChange={(list) => {
              set('authorList', list);
              set('authors', list.map((a) => a.trim()).filter(Boolean).join(', '));
            }}
          />
        </div>
        <PublicationClaimFields
          name={base}
          ownerName={submission?.user?.name ?? ''}
          allFromCampus={row?.allAuthorsFromCampus ?? null}
          claimedBySelf={row?.claimedBySelf ?? null}
          readOnly={readOnly}
          claimedByName={claimantFor(row?.title)}
          onChange={(all, self) => { set('allAuthorsFromCampus', all); set('claimedBySelf', self); }}
        />
      </div>
    );
  };

  // 2.3 controls. No publisher level is null ('' is not a Scope), and an
  // unchosen row scores 0 — it used to default to International.
  const scopeSelect = (name: string) => (
    <select {...register(name as any, { setValueAs: (v) => (v === '' || v == null ? null : v) })} className={inputCls}>
      <option value="">Select…</option>
      <option value="INTERNATIONAL">International</option>
      <option value="NATIONAL">National</option>
    </select>
  );
  const editedSelect = (name: string, editorLabel: string) => (
    <select {...register(name as any, { setValueAs: (v) => v === true || v === 'true' })} className={inputCls}>
      <option value="false">Published (Author)</option>
      <option value="true">{editorLabel}</option>
    </select>
  );
  // Per-row 2.3 working, from the same helper the engines score with. A chapter
  // also entered under 2.1-C would count twice, so it is flagged.
  const bookLine = (row: any, isChapter: boolean) => {
    const r = bookRowScore(row);
    const title = titleKey(row?.title);
    const dup = isChapter && !!title && ((watchedValues as any)?.cat2ConfBookChapters ?? []).some((c: any) => titleKey(c?.title) === title);
    return (
      <div className={`mt-2 text-xs ${r.score ? 'text-ink-muted' : 'text-amber-700'}`}>
        {r.reason} → <span className="font-medium">{r.score}</span>
        {dup && <span className="block text-amber-700 mt-0.5">⚠ Also entered under 2.1-C (book chapters from conferences) — a chapter should count in one place only.</span>}
      </div>
    );
  };

  // Row open/closed state, keyed `${arrayName}.${index}`. Absent = collapsed.
  const toggleRow = (key: string) => setOpenRows((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const appendOpen = (fa: { fields: unknown[]; append: (v: any) => void }, name: string, payload: any) => {
    const key = `${name}.${fa.fields.length}`;
    fa.append(payload);
    setOpenRows((prev) => new Set(prev).add(key));
  };
  const rowProps = (name: string, i: number, fa: { remove: (i: number) => void }, flagged = false) => {
    const key = `${name}.${i}`;
    const summary = rowSummary(name, (watchedValues as any)?.[name]?.[i]);
    const forced = readOnly;
    return {
      summary,
      flagged,
      forced,
      open: forced || openRows.has(key),
      onToggle: () => toggleRow(key),
      onRemove: () => {
        fa.remove(i);
        // Later rows shift down one index — carry their open state with them.
        setOpenRows((prev) => {
          const next = new Set<string>();
          for (const k of prev) {
            if (!k.startsWith(`${name}.`)) { next.add(k); continue; }
            const idx = Number(k.slice(name.length + 1));
            if (idx < i) next.add(k); else if (idx > i) next.add(`${name}.${idx - 1}`);
          }
          return next;
        });
      },
    };
  };
  const expandCollapseAll = (name: string, count: number) => (!readOnly && count > 1) ? (
    <div className="flex justify-end gap-3 mb-1 text-xs">
      <button type="button" className="text-primary-600 hover:text-primary-700"
        onClick={() => setOpenRows((prev) => { const next = new Set(prev); for (let k = 0; k < count; k++) next.add(`${name}.${k}`); return next; })}>Expand all</button>
      <button type="button" className="text-primary-600 hover:text-primary-700"
        onClick={() => setOpenRows((prev) => { const next = new Set<string>(); for (const k of prev) if (!k.startsWith(`${name}.`)) next.add(k); return next; })}>Collapse all</button>
    </div>
  ) : null;

  const addRowBtn = (label: string, onClick: () => void) => (
    <button type="button" onClick={onClick} className="flex items-center gap-1 text-sm text-primary-600 hover:text-primary-700 mt-2">
      <Plus size={14} /> {label}
    </button>
  );

  return (
    <div>
      {frozen && (
        <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="font-semibold">Locked for HoD review.</span> {frozen}
        </div>
      )}
      <div className="flex items-center gap-2 mb-4">
        <button onClick={() => navigate(-1)} className="text-ink-subtle hover:text-ink-secondary">
          <ArrowLeft size={16} />
        </button>
        <h1 className="text-xl font-bold text-ink-primary">
          {readOnly ? 'View' : 'Edit'} Submission #{submission?.submissionNumber}
        </h1>
        {submission && (
          <span className={`ml-3 px-2 py-0.5 rounded-full text-xs font-medium ${
            submission.status === 'DRAFT' ? 'bg-amber-100 text-amber-800' :
            submission.status === 'SUBMITTED' ? 'bg-primary-100 text-primary-800' :
            submission.status === 'UNDER_REVIEW' ? 'bg-purple-100 text-purple-800' :
            submission.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' :
            submission.status === 'REJECTED' ? 'bg-red-100 text-red-800' :
            'bg-surface-muted text-ink-primary'
          }`}>
            {submission.status}
          </span>
        )}
        {submission && (
          <span className="ml-auto flex items-center gap-3 text-xs text-ink-secondary">
            <button onClick={downloadDraftPdf} className="flex items-center gap-1 text-sm border border-surface-border px-3 py-1.5 rounded hover:bg-surface-muted text-ink-primary">
              <Download size={14} /> Download PDF
            </button>
            <span className="flex items-center gap-1.5">
              Live Self-Appraisal Total
              <ScoreBadge value={live.selfTotal} max={500} />
            </span>
          </span>
        )}
      </div>

      {!readOnly && submission?.status === 'DRAFT' && (
        <div className="mb-4 bg-primary-50 border border-primary-200 rounded p-3 text-sm text-primary-900">
          This draft carries across the whole academic year — keep adding to it quarter by quarter.
          {opensAt && (submitLocked
            ? <> Submission opens on <strong>{opensAtLabel}</strong>, once the Q4 review is over.</>
            : <> Submission is open — submit once your appraisal for the year is complete.</>)}
          {' '}Your HoD may check your proofs along the way.
        </div>
      )}

      {isOwner && submission?.status === 'DRAFT' && rejectedProofs.length > 0 && (
        <div className="mb-4 bg-red-50 border border-red-200 rounded p-3 text-sm text-red-800">
          <strong>{rejectedProofs.length} proof{rejectedProofs.length === 1 ? ' was' : 's were'} rejected.</strong>{' '}
          Replace {rejectedProofs.length === 1 ? 'it' : 'each one'} in its section (marked “Rejected” next to the field):
          <ul className="mt-1 list-disc list-inside text-xs">
            {rejectedProofs.map((p) => (
              <li key={p.id}>{p.section} — {p.item} ({p.field}){p.comment ? `: ${p.comment}` : ''}</li>
            ))}
          </ul>
        </div>
      )}

      {isOwner && submission?.status === 'DRAFT' && needsMoreProofs.length > 0 && (
        <div className="mb-4 bg-amber-50 border border-amber-200 rounded p-3 text-sm text-amber-900">
          <strong>More proof needed on {needsMoreProofs.length} item{needsMoreProofs.length === 1 ? '' : 's'}.</strong>{' '}
          The proof you uploaded is fine but incomplete — add the rest in each section (marked “More proof needed” next to the field). You are not red-listed.
          <ul className="mt-1 list-disc list-inside text-xs">
            {needsMoreProofs.map((p) => (
              <li key={p.id}>{p.section} — {p.item} ({p.field}){p.comment ? `: ${p.comment}` : ''}</li>
            ))}
          </ul>
        </div>
      )}

      {readOnly && (
        <div className="mb-4 bg-amber-50 border border-amber-200 rounded p-3 text-sm text-amber-900">
          This submission is <strong>{submission.status}</strong> and read-only.
          {submission.status === 'REJECTED' && ' Reviewer rejected — create a new draft to resubmit corrections.'}
          {submission.status === 'SUBMITTED' && ' Awaiting reviewer pickup. You may withdraw from the dashboard.'}
          {submission.status === 'UNDER_REVIEW' && ' Reviewer is evaluating. Comments will unlock once approved/rejected.'}
        </div>
      )}

      {isOwner && hodNote && (
        <div className="mb-4 bg-primary-50 border border-primary-200 rounded p-3">
          <div className="text-xs font-semibold text-primary-800 mb-1">Note from your HoD</div>
          <p className="text-sm text-ink-primary whitespace-pre-wrap">{hodNote.note}</p>
          <p className="text-[10px] text-ink-muted mt-1.5">Shared {new Date(hodNote.sharedAt).toLocaleDateString()}</p>
        </div>
      )}

      {/* Step indicators */}
      <div className="flex gap-1 mb-6 overflow-x-auto pb-1">
        {STEPS.map((s, i) => (
          <button
            key={i}
            onClick={() => goToStep(i)}
            disabled={saving}
            className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
              i === step ? 'bg-primary-600 text-white' : 'bg-surface-muted text-ink-secondary hover:bg-surface-border'
            }`}
          >
            {i + 1}. {s}
          </button>
        ))}
      </div>

      {!readOnly && (
        <div className="mb-3 rounded-md border border-primary-200 bg-primary-50 px-4 py-2.5 text-xs text-primary-800">
          <span className="font-semibold">Proof uploads:</span> PDF only, up to 5 MB each. For a larger file, use the <span className="font-medium">Link</span> option to paste a shareable link (e.g. Google Drive).
        </div>
      )}

      <form className="bg-white border border-surface-border rounded-md p-6">
        <fieldset disabled={readOnly} className={readOnly ? 'opacity-90' : ''}>
        {/* Step 0: Leave & Info */}
        {step === 0 && (
          <div className="space-y-4">
            <h2 className="font-semibold text-ink-primary mb-3">Part I — Leave Details</h2>
            <div className="grid grid-cols-2 gap-4">
              {(['clLeaves', 'elLeaves', 'hplLeaves', 'odLeaves'] as const).map((f) => (
                <div key={f}>
                  <label className={labelCls}>{f.replace('Leaves', '').toUpperCase()} Leaves</label>
                  <input type="number" {...register(f, { valueAsNumber: true })} className={inputCls} />
                </div>
              ))}
            </div>
            <div>
              <label className={labelCls}>Other Leaves</label>
              <input {...register('otherLeaves')} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Higher Qualification Acquired</label>
              <input {...register('higherQualAcquired')} className={inputCls} />
            </div>
          </div>
        )}

        {/* Step 1: Teaching */}
        {step === 1 && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink-secondary">Category 1 — Teaching</h2>
              <ScoreBadge value={live.cat1.total} max={150} />
            </div>
            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">1.1 Courses Taught — Lectures</h2>
                <ScoreBadge value={live.cat1.lectures} max={40} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">Per course: engagement (periods conducted ÷ planned) 96–100% → 10, 90–95% → 8, 80–89% → 6, below 80% → 4, plus 5 if a novel pedagogical method was used for at least 25% of the periods. Section max 40.</p>
              <p className="text-xs text-ink-muted mb-3">Lecture delivery score from periods conducted vs planned (+ novel pedagogy).</p>
              {expandCollapseAll('cat1Courses', courses.fields.length)}
              {courses.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat1Courses', i, courses)}>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className={labelCls}>Course Name</label>
                      <input {...register(`cat1Courses.${i}.courseName`)} className={inputCls} />
                    </div>
                    <div>
                      <label className={labelCls}>Section</label>
                      <input {...register(`cat1Courses.${i}.section`)} className={inputCls} placeholder="e.g. A" />
                    </div>
                    <div>
                      <label className={labelCls}>Level</label>
                      <select {...register(`cat1Courses.${i}.level`)} className={inputCls}>
                        <option value="BTECH">B.Tech</option>
                        <option value="MTECH">M.Tech</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Course Type</label>
                      <select {...register(`cat1Courses.${i}.courseType`)} className={inputCls}>
                        <option value="THEORY">Theory</option>
                        <option value="LAB">Lab</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Year/Sem</label>
                      <select {...register(`cat1Courses.${i}.yearSem`)} className={inputCls}>
                        <option value="">Select...</option>
                        {YEAR_SEM_OPTIONS.map((ys) => <option key={ys} value={ys}>{ys}</option>)}
                      </select>
                    </div>
                    {(() => {
                      // Theory is counted in periods, a lab in sessions — the
                      // scoring (conducted ÷ planned) is identical either way.
                      const isLab = (watchedValues as any)?.cat1Courses?.[i]?.courseType === 'LAB';
                      const unit = isLab ? 'Sessions' : 'Periods';
                      return (
                        <>
                          <div>
                            <label className={labelCls}>{unit} Planned</label>
                            <input {...numField(`cat1Courses.${i}.periodPlanned`, { min: 0, integer: true })} className={inputCls} />
                          </div>
                          <div>
                            <label className={labelCls}>{unit} Conducted</label>
                            <input {...numField(`cat1Courses.${i}.periodsConducted`, { min: 0, integer: true })} className={inputCls} />
                          </div>
                        </>
                      );
                    })()}
                    <div className="col-span-3">
                      <label className={labelCls}>Novel Pedagogy Method(s)</label>
                      {/* Tick every method used — selecting any marks it used. */}
                      {pedagogyField(`cat1Courses.${i}.novelPedagogyMethod`, `cat1Courses.${i}.novelPedagogyUsed`)}
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="flex items-center gap-2 text-sm text-ink-secondary">
                        {/* Unticking clears the method, or the method alone would still earn the 5. */}
                        <input type="checkbox" {...register(`cat1Courses.${i}.novelPedagogyUsed`, {
                          onChange: (e) => { if (!e.target.checked) setValue(`cat1Courses.${i}.novelPedagogyMethod`, '', { shouldDirty: true }); },
                        })} />
                        Novel Pedagogy Used
                      </label>
                    </div>
                  </div>
                  {(() => {
                    // Same helper the engines score with — the working, per course.
                    const row = (watchedValues as any)?.cat1Courses?.[i] ?? {};
                    const r = lectureRowScore(row);
                    const needsMethod = !!row.novelPedagogyUsed && !String(row.novelPedagogyMethod ?? '').trim();
                    return (
                      <div className="mt-2 text-xs text-ink-muted">
                        {r.pct == null ? 'Enter periods planned and conducted to score this course.' : `Engagement ${r.pct}% → ${r.engagement}`}
                        {r.novelty ? ' · Novel pedagogy +5' : ''}
                        {' · '}<span className="font-medium text-ink-secondary">Course total {r.total}/15</span>
                        {needsMethod && <span className="block text-amber-700 mt-1">Pick the novel pedagogy method you used.</span>}
                      </div>
                    );
                  })()}
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Course', () => appendOpen(courses, 'cat1Courses', { courseName: '', section: '',level: 'BTECH', courseType: 'THEORY', yearSem: '', periodPlanned: 0, periodsConducted: 0, novelPedagogyUsed: false, novelPedagogyMethod: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">1.2 Courses Taught — Attendance, Feedback &amp; Results</h2>
                <ScoreBadge value={live.cat1.attendanceFeedback} max={80} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">Per course max 20 — Attendance = (avg attendance % ÷ 100) × 5, Feedback out of 5, Results = (pass % ÷ 100) × 10. Section max 80.</p>
              <p className="text-xs text-ink-muted mb-3">Pick the course status first. An <strong>ongoing</strong> course has no feedback or results yet, so only class size and attendance are entered and scored; a <strong>completed</strong> course captures all fields.</p>
              {expandCollapseAll('cat1CourseResults', courseResults.fields.length)}
              {courseResults.fields.map((field, i) => {
                // Ongoing → attendance only (feedback + results come at completion).
                const ongoing = (watchedValues as any)?.cat1CourseResults?.[i]?.courseStatus === 'ONGOING';
                return (
                <CollapsibleRow key={field.id} {...rowProps('cat1CourseResults', i, courseResults)}>
                  <div className="grid grid-cols-4 gap-3">
                    <div className="col-span-2">
                      <label className={labelCls}>Name of the Course</label>
                      <input {...register(`cat1CourseResults.${i}.courseName`)} className={inputCls} />
                    </div>
                    <div>
                      <label className={labelCls}>Section</label>
                      <input {...register(`cat1CourseResults.${i}.section`)} className={inputCls} placeholder="e.g. A" />
                    </div>
                    <div>
                      <label className={labelCls}>Course Status</label>
                      <select {...register(`cat1CourseResults.${i}.courseStatus`)} className={inputCls}>
                        <option value="COMPLETED">Completed</option>
                        <option value="ONGOING">Ongoing</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Class Size (Y)</label>
                      <input {...numField(`cat1CourseResults.${i}.classSize`, { min: 0, integer: true })} className={inputCls} />
                    </div>
                    <div>
                      <label className={labelCls}>Avg. Attendance %</label>
                      <input {...numField(`cat1CourseResults.${i}.avgAttendancePct`, { min: 0, max: 100, step: '0.01' })} className={inputCls} />
                    </div>
                    {!ongoing && (
                      <>
                        <div>
                          <label className={labelCls}>Feedback Received (0-5)</label>
                          <input {...numField(`cat1CourseResults.${i}.feedbackReceived`, { min: 0, max: 5, step: '0.01' })} className={inputCls} />
                        </div>
                        <div>
                          <label className={labelCls}>Pass %</label>
                          <input {...numField(`cat1CourseResults.${i}.passPercentage`, { min: 0, max: 100, step: '0.01' })} className={inputCls} />
                        </div>
                      </>
                    )}
                  </div>
                </CollapsibleRow>
                );
              })}
              {addRowBtn('Add Course Result', () => appendOpen(courseResults, 'cat1CourseResults', { courseName: '', section: '',courseStatus: 'COMPLETED', classSize: 0, avgAttendancePct: 0, feedbackReceived: 0, passPercentage: 0 }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">1.3 Academic Projects Guided</h2>
                <ScoreBadge value={live.cat1.projects} max={20} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">B.Tech: mini project 2, major project 5 for each batch. M.Tech: mini project 3, major project 5 for each student. Section max 20.</p>
              {expandCollapseAll('cat1Projects', projects.fields.length)}
              {projects.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat1Projects', i, projects)}>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className={labelCls}>Course Level</label>
                    <select {...register(`cat1Projects.${i}.course`)} className={inputCls}>
                      <option value="BTECH">B.Tech</option>
                      <option value="MTECH">M.Tech</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Project Type</label>
                    <select {...register(`cat1Projects.${i}.projectType`)} className={inputCls}>
                      <option value="MINI">Mini</option>
                      <option value="MAJOR">Major</option>
                    </select>
                  </div>
                  {(() => {
                    // Same helper the engines score with — the working, per row.
                    const row = (watchedValues as any)?.cat1Projects?.[i] ?? {};
                    const r = projectRowScore(row);
                    return (
                      <>
                        <div>
                          <label className={labelCls}>Number of Projects Guided ({row.course === 'MTECH' ? 'students' : 'batches'})</label>
                          <input {...numField(`cat1Projects.${i}.count`, { min: 0, integer: true })} className={inputCls} />
                        </div>
                        <div className="col-span-3 text-xs text-ink-muted -mt-1">
                          {r.rate} per {r.unit} × {r.count} = <span className="font-medium text-ink-secondary">{r.score}</span>
                        </div>
                      </>
                    );
                  })()}
                </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Project Row', () => appendOpen(projects, 'cat1Projects', { course: 'BTECH', projectType: 'MINI', count: 0 }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">1.4 e-Content Development / Other Instructional Material</h2>
                <ScoreBadge value={live.cat1.eContent} max={5} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">2 marks for each e-content or other instructional material developed, with evidence — paste the link to it. Content is internally audited. Section max 5.</p>
              {expandCollapseAll('cat1EContent', eContent.fields.length)}
              {eContent.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat1EContent', i, eContent)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className={labelCls}>Course Name (B.Tech/M.Tech)</label><input {...register(`cat1EContent.${i}.courseName`)} className={inputCls} placeholder="e.g. Data Structures — B.Tech" /></div>
                    <div><label className={labelCls}>Name of the Content</label><input {...register(`cat1EContent.${i}.contentName`)} className={inputCls} /></div>
                    <div>
                      <label className={labelCls}>Nature of the Content</label>
                      {selectOther(`cat1EContent.${i}.nature`, ECONTENT_NATURES, undefined, 'Specify nature')}
                    </div>
                    <div>
                      <label className={labelCls}>Evidence Link (URL)</label>
                      <input {...register(`cat1EContent.${i}.evidenceFile`)} className={inputCls} placeholder="https://..." />
                    </div>
                  </div>
                  {(() => {
                    // Same helper the engines score with — no evidence link, no marks.
                    const r = eContentRowScore((watchedValues as any)?.cat1EContent?.[i] ?? {});
                    return r.evidence
                      ? <div className="mt-2 text-xs text-ink-muted">Evidence link given → <span className="font-medium text-ink-secondary">2</span></div>
                      : <div className="mt-2 text-xs text-amber-700">Add the evidence link (https://…) to score this item — currently 0.</div>;
                  })()}
                </CollapsibleRow>
              ))}
              {addRowBtn('Add e-Content', () => appendOpen(eContent, 'cat1EContent', { courseName: '', contentName: '', nature: 'Video', evidenceFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">1.5 Use of ICT &amp; Digital Platforms</h2>
                <ScoreBadge value={live.cat1.ict} max={5} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">LMS usage (Google Classroom, Moodle, MS Teams, etc.), online quizzes, digital assignments, flipped classrooms — 2 marks for each course with documentary evidence (paste the link). Section max 5.</p>
              {expandCollapseAll('cat1ICT', ict.fields.length)}
              {ict.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat1ICT', i, ict)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className={labelCls}>Course Name (B.Tech/M.Tech)</label><input {...register(`cat1ICT.${i}.courseName`)} className={inputCls} placeholder="e.g. Data Structures — B.Tech" /></div>
                    <div>
                      <label className={labelCls}>Platform / Tool Used</label>
                      {selectOther(`cat1ICT.${i}.platform`, ICT_PLATFORMS, undefined, 'Specify platform or tool')}
                    </div>
                    <div>
                      <label className={labelCls}>Nature of Use</label>
                      {selectOther(`cat1ICT.${i}.natureOfUse`, ICT_USES, undefined, 'Specify how it was used')}
                    </div>
                    <div>
                      <label className={labelCls}>Evidence Link (URL)</label>
                      <input {...register(`cat1ICT.${i}.evidenceFile`)} className={inputCls} placeholder="https://..." />
                    </div>
                  </div>
                  {(() => {
                    // Same helper the engines score with — no evidence link, no marks.
                    const r = ictRowScore((watchedValues as any)?.cat1ICT?.[i] ?? {});
                    return r.evidence
                      ? <div className="mt-2 text-xs text-ink-muted">Evidence link given → <span className="font-medium text-ink-secondary">2</span></div>
                      : <div className="mt-2 text-xs text-amber-700">Add the evidence link (https://…) to score this course — currently 0.</div>;
                  })()}
                </CollapsibleRow>
              ))}
              {addRowBtn('Add ICT Usage', () => appendOpen(ict, 'cat1ICT', { courseName: '', platform: 'Google Classroom', natureOfUse: 'Assignments', evidenceFile: '' }))}
            </details>
          </div>
        )}

        {/* Step 2: Research */}
        {step === 2 && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink-secondary">Category 2 — Research</h2>
              <ScoreBadge value={live.cat2.total} max={150} />
            </div>
            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.1-A Journal Publications</h2>
                <span className="flex items-center gap-1.5">
                  <span className="text-xs text-ink-muted">(2.1 combined: A + B + C)</span>
                  <ScoreBadge value={live.cat2.publications} max={60} />
                </span>
              </summary>
              <p className="text-xs text-ink-muted mb-3">2.1 Research Papers Published in Journals / Conferences / Book Chapters — max 60 across A, B and C. 15 for each paper in an SCI / SCIE / WoS or Scopus journal (ESCI, ICI and unindexed journals score 0). 10 for each indexed conference paper or indexed book chapter from a conference.</p>
              {expandCollapseAll('cat2Journals', journals.fields.length)}
              {journals.fields.map((field, i) => {
                const jStatus = (watchedValues as any)?.cat2Journals?.[i]?.status ?? '';
                const jPublished = jStatus === 'PUBLISHED' || jStatus === 'INDEXED';
                const jIndexed = jStatus === 'INDEXED';
                return (
                <CollapsibleRow key={field.id} {...rowProps('cat2Journals', i, journals, !jStatus || publicationMandatoryMissing((watchedValues as any)?.cat2Journals?.[i], 'journal').length > 0)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className={labelCls}>Title of the Publication</label><input {...register(`cat2Journals.${i}.title`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Name of the Journal</label><input {...register(`cat2Journals.${i}.journalName`)} className={inputCls} /></div>
                    {authorBlock(`cat2Journals.${i}`, (watchedValues as any)?.cat2Journals?.[i])}
                    {authorPositionBlock(`cat2Journals.${i}`, (watchedValues as any)?.cat2Journals?.[i])}
                    <div>
                      <label className={labelCls}>Status</label>
                      <select {...register(`cat2Journals.${i}.status`)} className={inputCls}>
                        <option value="">Select status…</option>
                        {JOURNAL_STATUS_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                      </select>
                    </div>
                    {/* Submitted / Accepted stop here — no detail, no proof. */}
                    {jPublished && <>
                      <div><label className={labelCls}>Volume</label><input {...register(`cat2Journals.${i}.volume`)} className={inputCls} /></div>
                      <div><label className={labelCls}>Issue No</label><input {...register(`cat2Journals.${i}.issueNo`)} className={inputCls} /></div>
                      <div><label className={labelCls}>Page Nos</label><input {...register(`cat2Journals.${i}.pageNos`)} className={inputCls} /></div>
                      <div><label className={labelCls}>Date of Publication</label><input type="date" {...register(`cat2Journals.${i}.dateOfPub`)} className={inputCls} /></div>
                      <div><label className={labelCls}>ISSN No.</label><input {...register(`cat2Journals.${i}.issn`)} className={inputCls} /></div>
                      <div><label className={labelCls}>DOI</label><input {...register(`cat2Journals.${i}.doi`)} className={inputCls} /></div>
                      <div><label className={labelCls}>Impact Factor</label><input type="number" step="0.01" {...register(`cat2Journals.${i}.impactFactor`, { valueAsNumber: true })} className={inputCls} /></div>
                      <div>
                        <label className={labelCls}>Impact Factor Source</label>
                        {selectOther(`cat2Journals.${i}.impactFactorSource`, IMPACT_FACTOR_SOURCES, 'Select...', 'Specify source')}
                      </div>
                      <div><label className={labelCls}>Quartile (if applicable)</label>{quartileSelect(`cat2Journals.${i}.quartile`)}</div>
                      <div><label className={labelCls}>Name of the Publisher</label><input {...register(`cat2Journals.${i}.publisher`)} className={inputCls} /></div>
                      <div><label className={labelCls}>Level of Circulation</label>{circulationSelect(`cat2Journals.${i}.scope`)}</div>
                      <div><label className={labelCls}>Link of the Paper</label><input {...register(`cat2Journals.${i}.paperLink`)} className={inputCls} /></div>
                      <div><label className={labelCls}>Link of the Journal</label><input {...register(`cat2Journals.${i}.venueLink`)} className={inputCls} /></div>
                      {proofField(`cat2Journals.${i}.proofFile`, '1st Page Proof')}
                    </>}
                    {/* Indexed adds the index and its proof — it is already published. */}
                    {jIndexed && <>
                      <div><label className={labelCls}>Indexed in</label>{indexSelect(`cat2Journals.${i}.indexed`, false)}</div>
                      {proofField(`cat2Journals.${i}.indexProofFile`, 'Index Proof')}
                    </>}
                  </div>
                  {jStatus && publicationLine('journal', (watchedValues as any)?.cat2Journals?.[i])}
                  {mandatoryBlock(publicationMandatoryMissing((watchedValues as any)?.cat2Journals?.[i], 'journal'))}
                  {!jStatus && <p className="mt-2 text-xs text-amber-700">Choose a status to continue.</p>}
                </CollapsibleRow>
                );
              })}
              {addRowBtn('Add Journal', () => appendOpen(journals, 'cat2Journals', { title: '', journalName: '', authors: '', authorList: [''], allAuthorsFromCampus: null, claimedBySelf: null, authorPosition: '', authorRoles: [], status: '', indexed: 'NONE', impactFactor: 0, impactFactorSource: '', volume: '', issueNo: '', pageNos: '', dateOfPub: '', quartile: '', publisher: '', scope: '', paperLink: '', venueLink: '', ugcCareListed: '', proofFile: '', indexProofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.1-B Conference Proceedings</h2>
                <span className="flex items-center gap-1.5">
                  <span className="text-xs text-ink-muted">(2.1 combined: A + B + C)</span>
                  <ScoreBadge value={live.cat2.publications} max={60} />
                </span>
              </summary>
              {expandCollapseAll('cat2Conferences', conferences.fields.length)}
              {conferences.fields.map((field, i) => {
                const cStatus = (watchedValues as any)?.cat2Conferences?.[i]?.status ?? '';
                const cPublished = cStatus === 'PUBLISHED' || cStatus === 'INDEXED';
                const cIndexed = cStatus === 'INDEXED';
                return (
                <CollapsibleRow key={field.id} {...rowProps('cat2Conferences', i, conferences, !cStatus || publicationMandatoryMissing((watchedValues as any)?.cat2Conferences?.[i], 'conference').length > 0)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className={labelCls}>Title of the Publication</label><input {...register(`cat2Conferences.${i}.title`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Name of the Conference Proceedings</label><input {...register(`cat2Conferences.${i}.conferenceName`)} className={inputCls} /></div>
                    {authorBlock(`cat2Conferences.${i}`, (watchedValues as any)?.cat2Conferences?.[i])}
                    {authorPositionBlock(`cat2Conferences.${i}`, (watchedValues as any)?.cat2Conferences?.[i])}
                    <div>
                      <label className={labelCls}>Status</label>
                      <select {...register(`cat2Conferences.${i}.status`)} className={inputCls}>
                        <option value="">Select status…</option>
                        {CONFERENCE_STATUS_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                      </select>
                    </div>
                    {/* Submitted / Accepted / Presented stop here — no detail, no proof. */}
                    {cPublished && <>
                      <div><label className={labelCls}>Volume</label><input {...register(`cat2Conferences.${i}.volume`)} className={inputCls} /></div>
                      <div><label className={labelCls}>Issue No</label><input {...register(`cat2Conferences.${i}.issueNo`)} className={inputCls} /></div>
                      <div><label className={labelCls}>Page Nos</label><input {...register(`cat2Conferences.${i}.pageNos`)} className={inputCls} /></div>
                      <div><label className={labelCls}>Date of Publication</label><input type="date" {...register(`cat2Conferences.${i}.dateOfPub`)} className={inputCls} /></div>
                      <div><label className={labelCls}>ISSN / ISBN</label><input {...register(`cat2Conferences.${i}.issn`)} className={inputCls} /></div>
                      <div><label className={labelCls}>DOI</label><input {...register(`cat2Conferences.${i}.doi`)} className={inputCls} /></div>
                      <div><label className={labelCls}>Impact Factor</label><input type="number" step="0.01" {...register(`cat2Conferences.${i}.impactFactor`, { valueAsNumber: true })} className={inputCls} /></div>
                      <div><label className={labelCls}>Quartile (if applicable)</label>{quartileSelect(`cat2Conferences.${i}.quartile`)}</div>
                      <div><label className={labelCls}>Name of the Publisher</label><input {...register(`cat2Conferences.${i}.publisher`)} className={inputCls} /></div>
                      <div><label className={labelCls}>Level of Circulation</label>{circulationSelect(`cat2Conferences.${i}.scope`)}</div>
                      <div><label className={labelCls}>Link of the Paper</label><input {...register(`cat2Conferences.${i}.paperLink`)} className={inputCls} /></div>
                      <div><label className={labelCls}>Link of the Conference</label><input {...register(`cat2Conferences.${i}.venueLink`)} className={inputCls} /></div>
                      {proofField(`cat2Conferences.${i}.proofFile`, '1st Page Proof')}
                    </>}
                    {/* Indexed adds the index and its proof — it is already published. */}
                    {cIndexed && <>
                      <div><label className={labelCls}>Indexed in</label>{indexSelect(`cat2Conferences.${i}.indexed`, false)}</div>
                      {proofField(`cat2Conferences.${i}.indexProofFile`, 'Index Proof')}
                    </>}
                  </div>
                  {cStatus && publicationLine('conference', (watchedValues as any)?.cat2Conferences?.[i])}
                  {mandatoryBlock(publicationMandatoryMissing((watchedValues as any)?.cat2Conferences?.[i], 'conference'))}
                  {!cStatus && <p className="mt-2 text-xs text-amber-700">Choose a status to continue.</p>}
                </CollapsibleRow>
                );
              })}
              {addRowBtn('Add Conference', () => appendOpen(conferences, 'cat2Conferences', { title: '', conferenceName: '', authors: '', authorList: [''], allAuthorsFromCampus: null, claimedBySelf: null, authorPosition: '', authorRoles: [], status: '', volume: '', issueNo: '', pageNos: '', dateOfPub: '', issn: '', doi: '', impactFactor: 0, indexed: 'NONE', quartile: '', publisher: '', scope: '', paperLink: '', venueLink: '', ugcCareListed: '', presentationStatus: '', proofFile: '', indexProofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.1-C Book Chapters (from Conferences)</h2>
                <span className="flex items-center gap-1.5">
                  <span className="text-xs text-ink-muted">(2.1 combined: A + B + C)</span>
                  <ScoreBadge value={live.cat2.publications} max={60} />
                </span>
              </summary>
              <p className="text-xs text-ink-muted mb-3">Book chapters derived from a conference proceeding — 10 each when indexed, part of 2.1. Other book chapters belong in 2.3.</p>
              {expandCollapseAll('cat2ConfBookChapters', confBookChapters.fields.length)}
              {confBookChapters.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat2ConfBookChapters', i, confBookChapters)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className={labelCls}>Title of the Chapter</label><input {...register(`cat2ConfBookChapters.${i}.title`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Name of the Conference Proceedings</label><input {...register(`cat2ConfBookChapters.${i}.conferenceName`)} className={inputCls} /></div>
                    {authorBlock(`cat2ConfBookChapters.${i}`, (watchedValues as any)?.cat2ConfBookChapters?.[i])}
                    {authorPositionBlock(`cat2ConfBookChapters.${i}`, (watchedValues as any)?.cat2ConfBookChapters?.[i])}
                    <div><label className={labelCls}>Volume</label><input {...register(`cat2ConfBookChapters.${i}.volume`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Issue No</label><input {...register(`cat2ConfBookChapters.${i}.issueNo`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Page Nos</label><input {...register(`cat2ConfBookChapters.${i}.pageNos`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Date of Publication</label><input type="date" {...register(`cat2ConfBookChapters.${i}.dateOfPub`)} className={inputCls} /></div>
                    <div><label className={labelCls}>ISSN / ISBN</label><input {...register(`cat2ConfBookChapters.${i}.issn`)} className={inputCls} /></div>
                    <div><label className={labelCls}>DOI</label><input {...register(`cat2ConfBookChapters.${i}.doi`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Impact Factor</label><input type="number" step="0.01" {...register(`cat2ConfBookChapters.${i}.impactFactor`, { valueAsNumber: true })} className={inputCls} /></div>
                    <div><label className={labelCls}>Indexed in</label>{indexSelect(`cat2ConfBookChapters.${i}.indexed`)}</div>
                    <div><label className={labelCls}>Quartile (if applicable)</label>{quartileSelect(`cat2ConfBookChapters.${i}.quartile`)}</div>
                    {proofField(`cat2ConfBookChapters.${i}.proofFile`)}
                  </div>
                  {publicationLine('chapter', (watchedValues as any)?.cat2ConfBookChapters?.[i])}
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Conference Book Chapter', () => appendOpen(confBookChapters, 'cat2ConfBookChapters', { title: '', conferenceName: '', authors: '', authorList: [''], allAuthorsFromCampus: null, claimedBySelf: null, authorPosition: '', authorRoles: [], volume: '', issueNo: '', pageNos: '', dateOfPub: '', issn: '', doi: '', impactFactor: 0, indexed: 'NONE', quartile: '', proofFile: '' }))}
            </details>


            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.2 Citations of Research Publications / Books</h2>
                <ScoreBadge value={live.cat2.citations} max={5} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">Only Scopus / WoS citations are considered. Score from cumulative citations: 3–10 → 1, 11–50 → 2, 51–100 → 3, more than 100 → 5. Max 5.</p>
              <div className="grid grid-cols-3 gap-3">
                <div><label className={labelCls}>No. of Publications / Books till date</label><input type="number" min={0} step={1} {...register('cat2Citations.totalPubsTillDate', { valueAsNumber: true })} className={inputCls} /></div>
                <div><label className={labelCls}>No. of Publications / Books with Citations</label><input type="number" min={0} step={1} {...register('cat2Citations.pubsWithCitations', { valueAsNumber: true })} className={inputCls} /></div>
                <div><label className={labelCls}>Total No. of Citations (Scopus / WoS only)</label><input type="number" min={0} step={1} {...register('cat2Citations.totalCitations', { valueAsNumber: true })} className={inputCls} /></div>
                <div><label className={labelCls}>h-Index (Scopus)</label><input type="number" min={0} step={1} {...register('cat2Citations.hIndexScopus', { valueAsNumber: true })} className={inputCls} /></div>
                <div><label className={labelCls}>h-Index (WoS)</label><input type="number" min={0} step={1} {...register('cat2Citations.hIndexWos', { valueAsNumber: true })} className={inputCls} /></div>
              </div>
              {(() => {
                // Same band helper the engines score with; warnings never block or change the score.
                const c = (watchedValues as any)?.cat2Citations ?? {};
                const total = Number.isFinite(c.totalCitations) ? c.totalCitations : 0;
                return (
                  <>
                    <div className="mt-2 text-xs text-ink-muted">{total} citations → <span className="font-medium text-ink-secondary">{citationScore(total)}</span></div>
                    {citationWarnings(c).map((w) => <div key={w} className="mt-1 text-xs text-amber-700">⚠ {w}</div>)}
                  </>
                );
              })()}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.3 Books and Academic Book Chapters Published / Edited</h2>
                <ScoreBadge value={live.cat2.books} max={10} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">International publisher: author 10, editor 5. National publisher: author 5, editor 3. Books and chapters share one maximum of 10. Choose National or International for every entry — a row without it scores 0.</p>

              <h3 className="text-sm font-semibold text-ink-secondary mb-2">Books</h3>
              {expandCollapseAll('cat2Books', books.fields.length)}
              {books.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat2Books', i, books)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className={labelCls}>Title of the Book</label><input {...register(`cat2Books.${i}.title`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Authors (as appeared on the book)</label><input {...register(`cat2Books.${i}.authors`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Publisher Details</label><input {...register(`cat2Books.${i}.publisher`)} className={inputCls} /></div>
                    <div><label className={labelCls}>ISBN No.</label><input {...register(`cat2Books.${i}.isbn`)} className={inputCls} /></div>
                    <div><label className={labelCls}>National / International</label>{scopeSelect(`cat2Books.${i}.scope`)}</div>
                    <div><label className={labelCls}>Published / Edited</label>{editedSelect(`cat2Books.${i}.isEdited`, 'Edited (Editor)')}</div>
                    {proofField(`cat2Books.${i}.proofFile`, 'Cover / Proof')}
                  </div>
                  {bookLine((watchedValues as any)?.cat2Books?.[i], false)}
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Book', () => appendOpen(books, 'cat2Books', { title: '', authors: '', publisher: '', isbn: '', isEdited: false, scope: null, proofFile: '' }))}

              <h3 className="text-sm font-semibold text-ink-secondary mt-5 mb-2">Academic Book Chapters</h3>
              {expandCollapseAll('cat2BookChapters', bookChapters.fields.length)}
              {bookChapters.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat2BookChapters', i, bookChapters)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className={labelCls}>Title of the Chapter / Article</label><input {...register(`cat2BookChapters.${i}.title`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Authors (as appeared on the chapter)</label><input {...register(`cat2BookChapters.${i}.authors`)} className={inputCls} /></div>
                    <div>
                      <label className={labelCls}>Author Position (First / Second / Other)</label>
                      {selectOther(`cat2BookChapters.${i}.authorPosition`, AUTHOR_POSITIONS, 'Select…', 'Specify position')}
                    </div>
                    <div><label className={labelCls}>Publisher Details</label><input {...register(`cat2BookChapters.${i}.publisher`)} className={inputCls} /></div>
                    <div><label className={labelCls}>ISBN No.</label><input {...register(`cat2BookChapters.${i}.isbn`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Details of Chapter Contributed (chapter no. etc.)</label><input {...register(`cat2BookChapters.${i}.chapterNo`)} className={inputCls} /></div>
                    <div><label className={labelCls}>National / International</label>{scopeSelect(`cat2BookChapters.${i}.scope`)}</div>
                    <div><label className={labelCls}>Published / Edited</label>{editedSelect(`cat2BookChapters.${i}.isEdited`, 'Edited (Editor of the book)')}</div>
                    {proofField(`cat2BookChapters.${i}.proofFile`, 'Cover / Proof')}
                  </div>
                  {bookLine((watchedValues as any)?.cat2BookChapters?.[i], true)}
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Book Chapter', () => appendOpen(bookChapters, 'cat2BookChapters', { title: '', authors: '', authorPosition: '', authorRoles: [], publisher: '', isbn: '', chapterNo: '', isEdited: false, scope: null, proofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.4 Patents / Transfer of Technology / Trade Marks / Copyrights / Any Other IPR</h2>
                <ScoreBadge value={live.cat2.patents} max={20} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">Published 5, Granted 10 — for any kind of IPR. A filing alone scores 0. Transfer of Technology: choose Type of IPR → Other and describe it. Max 20.</p>
              {expandCollapseAll('cat2Patents', patents.fields.length)}
              {patents.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat2Patents', i, patents, patentMandatoryMissing((watchedValues as any)?.cat2Patents?.[i]).length > 0)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className={labelCls}>Title of the Patent / Design / etc.</label><input {...register(`cat2Patents.${i}.title`)} className={inputCls} /></div>
                    <div>
                      <label className={labelCls}>Country</label>
                      <select {...register(`cat2Patents.${i}.country`)} className={inputCls}>
                        <option value="India">India</option>
                        <option value="US">US</option>
                      </select>
                    </div>
                    <div><label className={labelCls}>Name of the Inventor(s)</label><input {...register(`cat2Patents.${i}.inventors`)} className={inputCls} /></div>
                    <div>
                      <label className={labelCls}>Status (Filed / Published / Granted)</label>
                      {(() => {
                        const reg = register(`cat2Patents.${i}.status`);
                        return (
                          <select
                            {...reg}
                            className={inputCls}
                            onChange={(e) => {
                              reg.onChange(e); // keep RHF's own handler
                              const v = e.target.value;
                              // Drop dates the row no longer shows so a downgraded
                              // status can't persist a stale publication/grant date.
                              if (v !== 'GRANTED') {
                                setValue(`cat2Patents.${i}.dateOfGrant`, '', { shouldDirty: true });
                                setValue(`cat2Patents.${i}.validDuration`, '', { shouldDirty: true });
                              }
                              if (v === 'FILED') setValue(`cat2Patents.${i}.dateOfPub`, '', { shouldDirty: true });
                            }}
                          >
                            <option value="FILED">Filed</option><option value="PUBLISHED">Published</option><option value="GRANTED">Granted</option>
                          </select>
                        );
                      })()}
                    </div>
                    <div>
                      <label className={labelCls}>Type of IPR</label>
                      <select {...register(`cat2Patents.${i}.iprType`)} className={inputCls}>
                        <option value="">Select...</option>
                        <option value="Patent">Patent</option>
                        <option value="Copyright">Copyright</option>
                        <option value="Trademark">Trademark</option>
                        <option value="Design">Design</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    {(watchedValues as any)?.cat2Patents?.[i]?.iprType === 'Other' && (
                      <div><label className={labelCls}>IPR Type — specify</label><input {...register(`cat2Patents.${i}.iprTypeOther`)} className={inputCls} /></div>
                    )}
                    <div>
                      <label className={labelCls}>Patent Type</label>
                      <select {...register(`cat2Patents.${i}.patentType`)} className={inputCls}>
                        <option value="">Select...</option>
                        <option value="Utility">Utility</option>
                        <option value="Process">Process</option>
                      </select>
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="flex items-center gap-2 text-sm text-ink-secondary">
                        <input type="checkbox" {...register(`cat2Patents.${i}.applicantIsInstitute`)} />
                        Institute is the applicant
                      </label>
                    </div>
                    <div><label className={labelCls}>Application / Patent Number</label><input {...register(`cat2Patents.${i}.appNumber`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Date of Filing</label><input type="date" {...register(`cat2Patents.${i}.dateOfFiling`)} className={inputCls} /></div>
                    {['PUBLISHED', 'GRANTED'].includes((watchedValues as any)?.cat2Patents?.[i]?.status) && (
                      <div><label className={labelCls}>Date of Publication</label><input type="date" {...register(`cat2Patents.${i}.dateOfPub`)} className={inputCls} /></div>
                    )}
                    {(watchedValues as any)?.cat2Patents?.[i]?.status === 'GRANTED' && (
                      <div><label className={labelCls}>Date of Grant</label><input type="date" {...register(`cat2Patents.${i}.dateOfGrant`)} className={inputCls} /></div>
                    )}
                    {(watchedValues as any)?.cat2Patents?.[i]?.status === 'GRANTED' && (
                      <div><label className={labelCls}>Valid Duration</label><input {...register(`cat2Patents.${i}.validDuration`)} className={inputCls} /></div>
                    )}
                    {proofField(`cat2Patents.${i}.proofFile`)}
                  </div>
                  {(() => {
                    // Same helper the engines score with; warnings never block or change the score.
                    const all = (watchedValues as any)?.cat2Patents ?? [];
                    const r = patentRowScore(all[i]);
                    return (
                      <div className={`mt-2 text-xs ${r.score ? 'text-ink-muted' : 'text-amber-700'}`}>
                        {r.reason} → <span className="font-medium">{r.score}</span>
                        {patentWarnings(all, i).map((w) => <span key={w} className="block text-amber-700 mt-0.5">⚠ {w}</span>)}
                      </div>
                    );
                  })()}
                  {mandatoryBlock(patentMandatoryMissing((watchedValues as any)?.cat2Patents?.[i]))}
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Patent', () => appendOpen(patents, 'cat2Patents', { title: '', country: 'India', inventors: '', status: 'FILED', iprType: '', iprTypeOther: '', patentType: '', applicantIsInstitute: false, appNumber: '', dateOfFiling: '', dateOfPub: '', dateOfGrant: '', validDuration: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.5 Sponsored Research Projects</h2>
                <ScoreBadge value={live.cat2.sponsoredProjects} max={20} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">Ongoing 20 and Applied 5 for each project, up to a maximum of 20. Completed projects are listed for the record but do not score.</p>
              {expandCollapseAll('cat2Projects', cat2Proj.fields.length)}
              {cat2Proj.fields.map((field, i) => {
                const row = (watchedValues as any)?.cat2Projects?.[i] ?? {};
                const r = sponsoredProjectRowScore(row);
                const statusReg = register(`cat2Projects.${i}.status`);
                return (
                <CollapsibleRow key={field.id} {...rowProps('cat2Projects', i, cat2Proj)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className={labelCls}>Title of the Project</label><input {...register(`cat2Projects.${i}.title`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Funding Agency</label><input {...register(`cat2Projects.${i}.fundingAgency`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Amount (Rs. Lakhs)</label><input type="number" min={0} step="0.1" {...register(`cat2Projects.${i}.amountLakhs`, { valueAsNumber: true })} className={inputCls} /></div>
                    <div>
                      <label className={labelCls}>Principal Investigator / Co-investigator</label>
                      <select {...register(`cat2Projects.${i}.role`)} className={inputCls}>
                        <option value="PI">Principal Investigator</option><option value="Co-PI">Co-investigator</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Status (Applied / Ongoing / Completed)</label>
                      <select
                        {...statusReg}
                        className={inputCls}
                        onChange={(e) => {
                          statusReg.onChange(e); // keep RHF's own handler
                          // The PDF asks for the application date only for Applied projects and the
                          // duration only for Ongoing / Completed ones — drop whichever no longer shows.
                          if (e.target.value === 'APPLIED') {
                            setValue(`cat2Projects.${i}.durationPeriod`, '', { shouldDirty: true });
                            setValue(`cat2Projects.${i}.dateOfGrant`, '', { shouldDirty: true });
                          } else {
                            setValue(`cat2Projects.${i}.dateOfApplication`, '', { shouldDirty: true });
                          }
                        }}
                      >
                        <option value="APPLIED">Applied</option><option value="ONGOING">Ongoing</option><option value="COMPLETED">Completed</option>
                      </select>
                    </div>
                    {row.status === 'APPLIED' ? (
                      <div><label className={labelCls}>Date of Application</label><input type="date" {...register(`cat2Projects.${i}.dateOfApplication`)} className={inputCls} /></div>
                    ) : (
                      <>
                        {periodDates(`cat2Projects.${i}`, 'durationPeriod')}
                        <div><label className={labelCls}>Date of Grant / Sanction</label><input type="date" {...register(`cat2Projects.${i}.dateOfGrant`)} className={inputCls} /></div>
                      </>
                    )}
                    {proofField(`cat2Projects.${i}.proofFile`)}
                  </div>
                  {/* Same helper the engines score with; warnings never block or change the score. */}
                  <div className={`mt-2 text-xs ${r.score ? 'text-ink-muted' : 'text-amber-700'}`}>
                    {r.reason} → <span className="font-medium">{r.score}</span>
                    {sponsoredProjectWarnings(row).map((w) => <span key={w} className="block text-amber-700 mt-0.5">⚠ {w}</span>)}
                  </div>
                </CollapsibleRow>
                );
              })}
              {addRowBtn('Add Project', () => appendOpen(cat2Proj, 'cat2Projects', { title: '', fundingAgency: '', amountLakhs: 0, role: 'PI', status: 'APPLIED', durationPeriod: '', dateOfApplication: '', dateOfGrant: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.6 Consultancy Projects</h2>
                <ScoreBadge value={live.cat2.consultancy} max={10} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">Per project, by amount: up to Rs. 1 lakh 2, up to 2 lakh 4, up to 5 lakh 6, up to 10 lakh 8, above 10 lakh 10. Max 10.</p>
              {expandCollapseAll('cat2Consultancy', consultancy.fields.length)}
              {consultancy.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat2Consultancy', i, consultancy)}>
                <div className="grid grid-cols-3 gap-3">
                  <div><label className={labelCls}>Name of Consultancy Project</label><input {...register(`cat2Consultancy.${i}.name`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Consulting / Sponsoring Agency</label><input {...register(`cat2Consultancy.${i}.agency`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Amount (Rs. Lakhs)</label><input type="number" min={0} step="0.1" {...register(`cat2Consultancy.${i}.amountLakhs`, { valueAsNumber: true })} className={inputCls} /></div>
                  {proofField(`cat2Consultancy.${i}.proofFile`)}
                  <RowNote r={consultancyRowScore((watchedValues as any)?.cat2Consultancy?.[i])} />
                </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Consultancy', () => appendOpen(consultancy, 'cat2Consultancy', { name: '', agency: '', amountLakhs: 0, proofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.7 Research Guidance (PhD)</h2>
                <ScoreBadge value={live.cat2.guidance} max={5} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">Ph.D. guide 5 per candidate, co-guide 3. Max 5.</p>
              {expandCollapseAll('cat2Guidance', guidance.fields.length)}
              {guidance.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat2Guidance', i, guidance)}>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className={labelCls}>Research Scholar Name</label><input {...register(`cat2Guidance.${i}.studentName`)} className={inputCls} /></div>
                  <div><label className={labelCls}>University</label><input {...register(`cat2Guidance.${i}.university`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Thesis Title</label><input {...register(`cat2Guidance.${i}.thesisTitle`)} className={inputCls} /></div>
                  <div className="flex items-end pb-1">
                    <label className="flex items-center gap-2 text-sm text-ink-secondary">
                      <input type="checkbox" {...register(`cat2Guidance.${i}.isGuide`)} />
                      Supervisor (unchecked = Co-Supervisor)
                    </label>
                  </div>
                  {proofField(`cat2Guidance.${i}.proofFile`)}
                </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Guidance', () => appendOpen(guidance, 'cat2Guidance', { studentName: '', university: '', thesisTitle: '', isGuide: true, proofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.8 Research Interest Groups</h2>
                <ScoreBadge value={live.cat2.researchGroups} max={5} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">5 for participation with a tangible outcome — an entry with no outcome scores 0. Max 5.</p>
              {expandCollapseAll('cat2ResearchGroups', researchGroups.fields.length)}
              {researchGroups.fields.map((field, i) => {
                const row = (watchedValues as any)?.cat2ResearchGroups?.[i] ?? {};
                return (
                <CollapsibleRow key={field.id} {...rowProps('cat2ResearchGroups', i, researchGroups)}>
                <div className="grid grid-cols-3 gap-3">
                  <div><label className={labelCls}>Group Name</label><input {...register(`cat2ResearchGroups.${i}.groupName`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Size</label><input type="number" {...register(`cat2ResearchGroups.${i}.size`, { valueAsNumber: true })} className={inputCls} /></div>
                  <div><label className={labelCls}>Outcome (required to score)</label><input {...register(`cat2ResearchGroups.${i}.outcome`)} className={inputCls} /></div>
                  {proofField(`cat2ResearchGroups.${i}.proofFile`)}
                  <RowNote r={outcomeRowScore(row.groupName, row.outcome)} />
                </div>
                </CollapsibleRow>
                );
              })}
              {addRowBtn('Add Research Group', () => appendOpen(researchGroups, 'cat2ResearchGroups', { groupName: '', size: 1, outcome: '', proofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.9 Academic / Research Institution Collaborations</h2>
                <ScoreBadge value={live.cat2.linkages} max={10} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">Record any collaboration with an outside university, research lab or institute here. 5 per collaboration with an outcome (joint paper / project / shared facilities / student projects) — no outcome scores 0. Max 10 together with industry linkages below.</p>
              {expandCollapseAll('cat2Linkages', linkages.fields.length)}
              {linkages.fields.map((field, i) => {
                const row = (watchedValues as any)?.cat2Linkages?.[i] ?? {};
                return (
                <CollapsibleRow key={field.id} {...rowProps('cat2Linkages', i, linkages)}>
                <div className="grid grid-cols-3 gap-3">
                  <div><label className={labelCls}>Institution Name</label><input {...register(`cat2Linkages.${i}.instituteName`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Contact Person</label><input {...register(`cat2Linkages.${i}.contactPerson`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Outcome (required to score)</label><input {...register(`cat2Linkages.${i}.outcome`)} className={inputCls} /></div>
                  <RowNote r={outcomeRowScore(row.instituteName, row.outcome)} />
                </div>
                </CollapsibleRow>
                );
              })}
              {addRowBtn('Add Institution Collaboration', () => appendOpen(linkages, 'cat2Linkages', { instituteName: '', contactPerson: '', outcome: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.9 Industry Linkages (contd.)</h2>
                {/* No separate badge here — 2.9 is one subsection; the combined
                    /10 is shown on the "2.9 Academic / Research Institution
                    Collaborations" header above, so a second badge misled people
                    into thinking industry linkages add another 10. */}
                <span className="text-xs text-ink-muted whitespace-nowrap">counted in 2.9 above</span>
              </summary>
              <p className="text-xs text-ink-muted mb-3">Collaborations with a company or industry body. Scored together with the institution collaborations above — 5 per linkage with an outcome, 10 max across both.</p>
              {expandCollapseAll('cat2IndustryLinkages', industryLinkages.fields.length)}
              {industryLinkages.fields.map((field, i) => {
                const row = (watchedValues as any)?.cat2IndustryLinkages?.[i] ?? {};
                return (
                <CollapsibleRow key={field.id} {...rowProps('cat2IndustryLinkages', i, industryLinkages)}>
                <div className="grid grid-cols-3 gap-3">
                  <div><label className={labelCls}>Industry Name</label><input {...register(`cat2IndustryLinkages.${i}.industryName`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Contact Person</label><input {...register(`cat2IndustryLinkages.${i}.contactPerson`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Outcome (required to score)</label><input {...register(`cat2IndustryLinkages.${i}.outcome`)} className={inputCls} /></div>
                  <RowNote r={outcomeRowScore(row.industryName, row.outcome)} />
                </div>
                </CollapsibleRow>
                );
              })}
              {addRowBtn('Add Industry Linkage', () => appendOpen(industryLinkages, 'cat2IndustryLinkages', { industryName: '', contactPerson: '', outcome: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">2.10 Innovation / Start-ups</h2>
                <ScoreBadge value={live.cat2.startups} max={5} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">5 per activity with an outcome — no outcome scores 0. Max 5.</p>
              {expandCollapseAll('cat2Startups', startups.fields.length)}
              {startups.fields.map((field, i) => {
                const row = (watchedValues as any)?.cat2Startups?.[i] ?? {};
                return (
                <CollapsibleRow key={field.id} {...rowProps('cat2Startups', i, startups)}>
                <div className="grid grid-cols-3 gap-3">
                  <div><label className={labelCls}>Group Name</label><input {...register(`cat2Startups.${i}.groupName`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Activity</label><input {...register(`cat2Startups.${i}.activity`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Outcome (required to score)</label><input {...register(`cat2Startups.${i}.outcome`)} className={inputCls} /></div>
                  <RowNote r={outcomeRowScore(row.groupName, row.outcome)} />
                </div>
                </CollapsibleRow>
                );
              })}
              {addRowBtn('Add Startup', () => appendOpen(startups, 'cat2Startups', { groupName: '', activity: '', outcome: '' }))}
            </details>
          </div>
        )}

        {/* Step 3: Faculty Development */}
        {step === 3 && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink-secondary">Category 3 — Faculty Development</h2>
              <ScoreBadge value={live.cat3.total} max={100} />
            </div>
            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">3.1 Status of Ph.D.</h2>
                <ScoreBadge value={live.cat3.advQual} max={10} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">Highest applicable: Post-Doctoral / Awarded / Thesis Submitted / PG Degree / PG Diploma → 10, Cleared Pre-PhD → 8, Registered for Ph.D. → 5.</p>
              <div>
                <label className={labelCls}>Status of Ph.D.</label>
                <select value={phdStatus} onChange={(e) => setPhdStatus(e.target.value)} className={inputCls}>
                  <option value="none">None</option>
                  <option value="registeredForPhD">Registered for Ph.D.</option>
                  <option value="clearedPrePhD">Cleared Pre-PhD</option>
                  <option value="thesisSubmitted">Thesis Submitted</option>
                  <option value="awarded">Ph.D. Awarded</option>
                  <option value="postDoc">Post-Doctoral</option>
                  <option value="pgDegree">PG Degree</option>
                  <option value="pgDiploma">PG Diploma</option>
                </select>
              </div>
              <div className="mt-3">{proofField('cat3AdvQual.proofFile', 'Degree / Proof')}</div>
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">Conferences / Seminars / Workshops Attended</h2>
                <ScoreBadge value={live.cat3.conferencesAttended} max={20} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">Score 10 per entry, max 20.</p>
              {expandCollapseAll('cat3ConferencesAttended', conferencesAttended.fields.length)}
              {conferencesAttended.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat3ConferencesAttended', i, conferencesAttended)}>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className={labelCls}>Paper Title</label><input {...register(`cat3ConferencesAttended.${i}.paperTitle`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Authors</label><input {...register(`cat3ConferencesAttended.${i}.authors`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Conference / Seminar / Workshop</label><input {...register(`cat3ConferencesAttended.${i}.conferenceName`)} className={inputCls} /></div>
                  {periodDates(`cat3ConferencesAttended.${i}`, 'period')}
                  {proofField(`cat3ConferencesAttended.${i}.proofFile`, 'Certificate')}
                </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Conference Attended', () => appendOpen(conferencesAttended, 'cat3ConferencesAttended', { paperTitle: '', authors: '', conferenceName: '', period: '', proofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">3.2 Programs Organised</h2>
                <ScoreBadge value={live.cat3.organisedPrograms} max={20} />
              </summary>
              {expandCollapseAll('cat3Organised', organised.fields.length)}
              {organised.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat3Organised', i, organised)}>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className={labelCls}>Title</label><input {...register(`cat3Organised.${i}.title`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Type of Programme</label>{selectOther(`cat3Organised.${i}.programType`, ORGANISED_PROGRAM_TYPES, 'Select type…', 'Specify type')}</div>
                  {periodDates(`cat3Organised.${i}`, 'period')}
                  <div><label className={labelCls}>Sponsor</label><input {...register(`cat3Organised.${i}.sponsor`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Scope</label>
                    <select {...register(`cat3Organised.${i}.scope`)} className={inputCls}>
                      <option value="NATIONAL">National</option><option value="INTERNATIONAL">International</option>
                    </select>
                  </div>
                  <div><label className={labelCls}>Status</label>
                    <select {...register(`cat3Organised.${i}.status`)} className={inputCls}>
                      <option value="Completed">Completed</option><option value="Ongoing">Ongoing</option>
                    </select>
                  </div>
                  {proofField(`cat3Organised.${i}.proofFile`)}
                </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Program', () => appendOpen(organised, 'cat3Organised', { title: '', programType: '', period: '', sponsor: '', scope: 'NATIONAL', status: 'Completed', proofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">3.3 Resource Person</h2>
                <ScoreBadge value={live.cat3.resourcePerson} max={20} />
              </summary>
              {expandCollapseAll('cat3ResourcePerson', resourcePerson.fields.length)}
              {resourcePerson.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat3ResourcePerson', i, resourcePerson)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Program Type</label>
                      {selectOther(`cat3ResourcePerson.${i}.programType`, RESOURCE_PROGRAM_TYPES, undefined, 'Specify program type')}
                    </div>
                    <div><label className={labelCls}>Program Name</label><input {...register(`cat3ResourcePerson.${i}.programName`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Topic</label><input {...register(`cat3ResourcePerson.${i}.topic`)} className={inputCls} /></div>
                    {periodDates(`cat3ResourcePerson.${i}`, 'duration')}
                    <div><label className={labelCls}>Venue</label><input {...register(`cat3ResourcePerson.${i}.venue`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Organised By</label><input {...register(`cat3ResourcePerson.${i}.organisedBy`)} className={inputCls} /></div>
                    {proofField(`cat3ResourcePerson.${i}.proofFile`, 'Certificate')}
                  </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Resource Person Role', () => appendOpen(resourcePerson, 'cat3ResourcePerson', { programType: 'FDP', programName: '', topic: '', duration: '', venue: '', organisedBy: '', proofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">3.4 Editorial / Review Roles</h2>
                <ScoreBadge value={live.cat3.editorial} max={20} />
              </summary>
              {expandCollapseAll('cat3Editorial', editorial.fields.length)}
              {editorial.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat3Editorial', i, editorial)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Nature of Contribution</label>
                      {selectOther(`cat3Editorial.${i}.natureOfContrib`, EDITORIAL_NATURES, undefined, 'e.g. Program Chair')}
                    </div>
                    <div><label className={labelCls}>Organization / Journal</label><input {...register(`cat3Editorial.${i}.orgOrJournal`)} className={inputCls} /></div>
                    <div>
                      <label className={labelCls}>Scope</label>
                      <select {...register(`cat3Editorial.${i}.scope`)} className={inputCls}>
                        <option value="NATIONAL">National</option><option value="INTERNATIONAL">International</option>
                      </select>
                    </div>
                    {periodDates(`cat3Editorial.${i}`, 'dateDuration')}
                    {proofField(`cat3Editorial.${i}.proofFile`)}
                  </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Editorial Role', () => appendOpen(editorial, 'cat3Editorial', { natureOfContrib: 'Editorial Board', orgOrJournal: '', scope: 'NATIONAL', dateDuration: '', proofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">3.5 Training Attended</h2>
                <ScoreBadge value={live.cat3.training} max={25} />
              </summary>
              <p className="text-xs text-ink-muted mb-3">10 for more than 5 days, 5 for exactly 5 days, 2 for a shorter programme. Max 25.</p>
              {expandCollapseAll('cat3Training', training.fields.length)}
              {training.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat3Training', i, training)}>
                <div className="grid grid-cols-3 gap-3">
                  <div><label className={labelCls}>Name</label><input {...register(`cat3Training.${i}.name`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Type of Training</label>
                    {selectOther(`cat3Training.${i}.trainingType`, TRAINING_TYPES, 'Select…', 'Specify type')}
                  </div>
                  {periodDates(`cat3Training.${i}`, 'period', 'durationDays')}
                  <div><label className={labelCls}>Duration (Days, auto)</label><input type="number" readOnly {...register(`cat3Training.${i}.durationDays`, { valueAsNumber: true })} className={`${inputCls} bg-surface-muted`} /></div>
                  {proofField(`cat3Training.${i}.proofFile`, 'Certificate')}
                  <RowNote r={trainingRowScore((watchedValues as any)?.cat3Training?.[i])} />
                </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Training', () => appendOpen(training, 'cat3Training', { name: '', trainingType: '', period: '', durationDays: 0 }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">3.6 International Travel</h2>
                <ScoreBadge value={live.cat3.intlTravel} max={5} />
              </summary>
              {expandCollapseAll('cat3IntlTravel', intlTravel.fields.length)}
              {intlTravel.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat3IntlTravel', i, intlTravel)}>
                <div className="grid grid-cols-3 gap-3">
                  <div><label className={labelCls}>Purpose</label><input {...register(`cat3IntlTravel.${i}.purpose`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Place / University</label><input {...register(`cat3IntlTravel.${i}.placeOrUniv`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Outcome</label><input {...register(`cat3IntlTravel.${i}.outcome`)} className={inputCls} /></div>
                  <div>
                    <label className={labelCls}>Funding Source</label>
                    <select {...register(`cat3IntlTravel.${i}.fundingSource`)} className={inputCls}>
                      <option value="">Select...</option>
                      <option value="Self-funded">Self-funded</option>
                      <option value="Institute">Institute</option>
                      <option value="Sponsor">Sponsor</option>
                    </select>
                  </div>
                  {proofField(`cat3IntlTravel.${i}.proofFile`)}
                </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Travel', () => appendOpen(intlTravel, 'cat3IntlTravel', { purpose: '', placeOrUniv: '', outcome: '', fundingSource: '', proofFile: '' }))}
            </details>
          </div>
        )}

        {/* Step 4: Governance */}
        {step === 4 && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink-secondary">Category 4 — Governance</h2>
              <ScoreBadge value={live.cat4.total} max={50} />
            </div>
            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">4.1 Admin Responsibilities</h2>
                <ScoreBadge value={live.cat4.adminResp} max={40} />
              </summary>
              {expandCollapseAll('cat4AdminResp', adminResp.fields.length)}
              {adminResp.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat4AdminResp', i, adminResp)}>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className={labelCls}>Responsibility</label><input {...register(`cat4AdminResp.${i}.responsibility`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Level</label>
                    <select {...register(`cat4AdminResp.${i}.level`)} className={inputCls}>
                      <option>Institute</option><option>Department</option>
                    </select>
                  </div>
                  <div><label className={labelCls}>Work Involved</label><input {...register(`cat4AdminResp.${i}.workInvolved`)} className={inputCls} /></div>
                  {periodDates(`cat4AdminResp.${i}`, 'period')}
                </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Responsibility', () => appendOpen(adminResp, 'cat4AdminResp', { responsibility: '', level: 'Department', workInvolved: '', period: '1 Semester', proofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">4.2 Student Activities</h2>
                <ScoreBadge value={live.cat4.studentActivities} max={10} />
              </summary>
              {expandCollapseAll('cat4StudentAct', studentAct.fields.length)}
              {studentAct.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat4StudentAct', i, studentAct)}>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className={labelCls}>Activity</label><input {...register(`cat4StudentAct.${i}.activityName`)} className={inputCls} /></div>
                  {periodDates(`cat4StudentAct.${i}`, 'period')}
                </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Activity', () => appendOpen(studentAct, 'cat4StudentAct', { activityName: '', period: '', proofFile: '' }))}
            </details>
          </div>
        )}

        {/* Step 5: Supplementary */}
        {step === 5 && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink-secondary">Category 5 — Supplementary</h2>
              <ScoreBadge value={live.cat5.total} max={50} />
            </div>
            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">5.1 Professional Association</h2>
                <ScoreBadge value={live.cat5.memberships} max={15} />
              </summary>
              {expandCollapseAll('cat5Memberships', memberships.fields.length)}
              {memberships.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat5Memberships', i, memberships)}>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className={labelCls}>Association</label><input {...register(`cat5Memberships.${i}.association`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Status</label>
                    <select {...register(`cat5Memberships.${i}.status`)} className={inputCls}>
                      <option value="national_member">National Member</option>
                      <option value="international_member">International Member</option>
                      <option value="national_executive">National Executive</option>
                      <option value="life_member">Life Membership</option>
                    </select>
                  </div>
                </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Membership', () => appendOpen(memberships, 'cat5Memberships', { association: '', status: 'national_member', proofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">5.2 Awards</h2>
                <ScoreBadge value={live.cat5.awards} max={10} />
              </summary>
              {expandCollapseAll('cat5Awards', awards.fields.length)}
              {awards.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat5Awards', i, awards)}>
                <div className="grid grid-cols-3 gap-3">
                  <div><label className={labelCls}>Award Title</label><input {...register(`cat5Awards.${i}.awardType`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Organization</label><input {...register(`cat5Awards.${i}.organization`)} className={inputCls} /></div>
                  <div><label className={labelCls}>Level</label>
                    <select {...register(`cat5Awards.${i}.level`)} className={inputCls}>
                      <option value="international">International</option>
                      <option value="national">National</option>
                      <option value="state">State</option>
                    </select>
                  </div>
                  {proofField(`cat5Awards.${i}.proofFile`, 'Certificate')}
                </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Award', () => appendOpen(awards, 'cat5Awards', { awardType: '', organization: '', level: 'national' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">5.3 Differentiators</h2>
                <ScoreBadge value={live.cat5.differentiators} max={20} />
              </summary>
              {expandCollapseAll('cat5Differentiators', differentiators.fields.length)}
              {differentiators.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat5Differentiators', i, differentiators)}>
                <div className="grid grid-cols-3 gap-3">
                  <div><label className={labelCls}>Name</label><input {...register(`cat5Differentiators.${i}.name`)} className={inputCls} /></div>
                  <div>
                    <label className={labelCls}>Role</label>
                    <select {...register(`cat5Differentiators.${i}.role`)} className={inputCls}>
                      <option value="participating">Participating</option>
                      <option value="leading">Leading</option>
                      <option value="initiating">Initiating, shaping &amp; executing</option>
                    </select>
                  </div>
                </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Differentiator', () => appendOpen(differentiators, 'cat5Differentiators', { name: '', role: 'participating', proofFile: '' }))}
            </details>

            <details className="group border border-surface-border rounded-lg px-4 py-3 open:pb-4">
              <summary className="flex items-center justify-between cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
                <h2 className="font-semibold text-ink-primary before:content-['▸'] before:mr-2 before:inline-block before:text-ink-muted before:transition-transform group-open:before:rotate-90">5.4 Student Internships Arranged</h2>
                <ScoreBadge value={live.cat5.internships} max={5} />
              </summary>
              {expandCollapseAll('cat5Internships', internships.fields.length)}
              {internships.fields.map((field, i) => (
                <CollapsibleRow key={field.id} {...rowProps('cat5Internships', i, internships)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className={labelCls}>Industry / Institute</label><input {...register(`cat5Internships.${i}.industryOrInst`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Student Batch</label><input {...register(`cat5Internships.${i}.studentBatch`)} className={inputCls} /></div>
                    <div><label className={labelCls}>Internship Details</label><input {...register(`cat5Internships.${i}.internshipDetails`)} className={inputCls} /></div>
                    {periodDates(`cat5Internships.${i}`, 'period')}
                  </div>
                </CollapsibleRow>
              ))}
              {addRowBtn('Add Internship', () => appendOpen(internships, 'cat5Internships', { industryOrInst: '', studentBatch: '', internshipDetails: '', period: '', proofFile: '' }))}
            </details>
          </div>
        )}

        {/* Step 6: Preview */}
        {step === 6 && (
          <div className="space-y-5">
            <div>
              <h2 className="font-semibold text-ink-primary mb-1">Preview & Submit</h2>
              <p className="text-sm text-ink-secondary">Auto-saved + scored. Review breakdown below before submitting.</p>
            </div>

            {/* Row counts */}
            <div>
              <h3 className="text-sm font-semibold text-ink-secondary mb-2">Entry Counts</h3>
              <div className="grid grid-cols-3 gap-2 text-xs">
                {([
                  ['Cat 1 Courses', courses.fields.length],
                  ['Cat 1 Projects', projects.fields.length],
                  ['Cat 1 e-Content', eContent.fields.length],
                  ['Cat 1 ICT', ict.fields.length],
                  ['Cat 2 Journals', journals.fields.length],
                  ['Cat 2 Conferences', conferences.fields.length],
                  ['Cat 2 Conf Book Chapters', confBookChapters.fields.length],
                  ['Cat 2 Book Chapters', bookChapters.fields.length],
                  ['Cat 2 Books', books.fields.length],
                  ['Cat 2 Patents', patents.fields.length],
                  ['Cat 2 Sponsored Projects', cat2Proj.fields.length],
                  ['Cat 2 Consultancy', consultancy.fields.length],
                  ['Cat 2 PhD Guidance', guidance.fields.length],
                  ['Cat 2 Research Groups', researchGroups.fields.length],
                  ['Cat 2 Linkages', linkages.fields.length],
                  ['Cat 2 Startups', startups.fields.length],
                  ['Cat 3 Programs Organised', organised.fields.length],
                  ['Cat 3 Resource Person', resourcePerson.fields.length],
                  ['Cat 3 Editorial', editorial.fields.length],
                  ['Cat 3 Training', training.fields.length],
                  ['Cat 3 Intl Travel', intlTravel.fields.length],
                  ['Cat 4 Admin Resp', adminResp.fields.length],
                  ['Cat 4 Student Activities', studentAct.fields.length],
                  ['Cat 5 Memberships', memberships.fields.length],
                  ['Cat 5 Awards', awards.fields.length],
                  ['Cat 5 Differentiators', differentiators.fields.length],
                  ['Cat 5 Internships', internships.fields.length],
                ] as [string, number][]).map(([k, v]) => (
                  <div key={k} className="flex justify-between border border-surface-border rounded px-2 py-1.5">
                    <span className="text-ink-secondary">{k}</span>
                    <span className="font-semibold text-ink-primary">{v}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Score breakdown */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold text-ink-secondary">Self-Appraisal Score Breakdown</h3>
                <button type="button" onClick={loadScore} disabled={scoreLoading}
                  className="text-xs text-primary-600 hover:text-primary-700 disabled:opacity-50">
                  {scoreLoading ? 'Computing...' : 'Recompute'}
                </button>
              </div>

              {scoreLoading && !score && <p className="text-sm text-ink-muted">Computing score...</p>}

              {score && (
                <div className="space-y-3">
                  {([
                    ['Category 1 — Teaching', score.cat1, 150, [
                      ['1.1 Lectures', score.cat1.lectures, 40],
                      ['1.2 Attendance/Feedback/Results', score.cat1.attendanceFeedback, 80],
                      ['1.3 Projects', score.cat1.projects, 20],
                      ['1.4 e-Content', score.cat1.eContent, 5],
                      ['1.5 ICT', score.cat1.ict, 5],
                    ]],
                    ['Category 2 — Research', score.cat2, 150, [
                      ['2.1 Publications', score.cat2.publications, 60],
                      ['2.2 Citations', score.cat2.citations, 5],
                      ['2.3 Books & Book Chapters', score.cat2.books, 10],
                      ['2.4 Patents', score.cat2.patents, 20],
                      ['2.5 Sponsored Projects', score.cat2.sponsoredProjects, 20],
                      ['2.6 Consultancy', score.cat2.consultancy, 10],
                      ['2.7 Guidance', score.cat2.guidance, 5],
                      ['2.8 Research Groups', score.cat2.researchGroups, 5],
                      ['2.9 Institute & Industry Linkages', score.cat2.linkages, 10],
                      ['2.10 Innovation / Start-ups', score.cat2.startups, 5],
                    ]],
                    ['Category 3 — Faculty Development', score.cat3, 100, [
                      ['3.1 Advanced Qualification', score.cat3.advQual, 10],
                      ['3.2 Programs Organised', score.cat3.organisedPrograms, 20],
                      ['Conferences Attended', score.cat3.conferencesAttended, 20],
                      ['3.3 Resource Person', score.cat3.resourcePerson, 20],
                      ['3.4 Editorial', score.cat3.editorial, 20],
                      ['3.5 Training', score.cat3.training, 25],
                      ['3.6 International Travel', score.cat3.intlTravel, 5],
                    ]],
                    ['Category 4 — Governance', score.cat4, 50, [
                      ['4.1 Admin Responsibilities', score.cat4.adminResp, 40],
                      ['4.2 Student Activities', score.cat4.studentActivities, 10],
                    ]],
                    ['Category 5 — Supplementary', score.cat5, 50, [
                      ['5.1 Memberships', score.cat5.memberships, 15],
                      ['5.2 Awards', score.cat5.awards, 10],
                      ['5.3 Differentiators', score.cat5.differentiators, 20],
                      ['5.4 Internships', score.cat5.internships, 5],
                    ]],
                  ] as [string, any, number, [string, number, number][]][]).map(([catLabel, catObj, catMax, rows]) => (
                    <div key={catLabel} className="border border-surface-border rounded overflow-hidden">
                      <div className="flex justify-between items-center bg-surface-muted px-3 py-2 border-b border-surface-border">
                        <span className="text-sm font-semibold text-ink-primary">{catLabel}</span>
                        <span className="text-sm font-bold text-primary-700">{fmt(catObj.total)} / {catMax}</span>
                      </div>
                      <div className="divide-y divide-surface-border">
                        {rows.map(([rk, rv, rm]) => (
                          <div key={rk} className="flex justify-between px-3 py-1.5 text-xs">
                            <span className="text-ink-secondary">{rk}</span>
                            <span className="font-medium text-ink-primary">{fmt(rv)} / {rm}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}

                  <div className="bg-primary-50 border border-primary-200 rounded p-3 flex justify-between items-center">
                    <span className="text-sm font-semibold text-primary-900">Self-Appraisal Total (Cat 1-5)</span>
                    <span className="text-lg font-bold text-primary-900">{fmt(score.selfTotal)} / 500</span>
                  </div>
                  <p className="text-xs text-ink-muted">
                    Category 6 (Core Values, max 50) and final Grand Total are filled by HoD/Reviewer and not visible to you per policy.
                  </p>
                </div>
              )}
            </div>

            <div className="bg-amber-50 border border-amber-200 rounded p-3 text-sm text-amber-900">
              {submitLocked
                ? <>Submission opens on <strong>{opensAtLabel}</strong>, once the Q4 review is over. Until then this draft stays open — keep it up to date through the year.</>
                : 'Submit once, when your appraisal for the year is complete. After that you cannot edit until the reviewer responds.'}
            </div>
          </div>
        )}

        </fieldset>

        {/* Navigation */}
        <div className="flex justify-between mt-6 pt-4 border-t border-surface-border">
          <button
            type="button"
            onClick={() => goToStep(Math.max(0, step - 1))}
            disabled={step === 0 || saving}
            className="flex items-center gap-2 text-sm text-ink-secondary hover:text-ink-primary disabled:opacity-30"
          >
            <ArrowLeft size={14} /> Previous
          </button>

          <div className="flex gap-2">
            {!readOnly && (
              <button
                type="button"
                onClick={() => saveData().catch(() => { /* already shown as a toast */ })}
                disabled={saving}
                className="text-sm border border-surface-border px-4 py-2 rounded hover:bg-surface-muted disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Draft'}
              </button>
            )}

            {step < STEPS.length - 1 ? (
              <button
                type="button"
                onClick={() => goToStep(step + 1)}
                disabled={saving}
                className="flex items-center gap-2 text-sm bg-primary-600 text-white px-4 py-2 rounded hover:bg-primary-700 disabled:opacity-50"
              >
                Next <ArrowRight size={14} />
              </button>
            ) : !readOnly ? (
              <div className="flex flex-col items-end gap-1">
                <button
                  type="button"
                  onClick={submitAppraisal}
                  disabled={submitLocked || saving}
                  title={submitLocked ? `Submission opens on ${opensAtLabel}` : undefined}
                  className="flex items-center gap-2 text-sm bg-green-600 text-white px-4 py-2 rounded hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {submitLocked ? <Lock size={14} /> : <Send size={14} />} Submit Appraisal
                </button>
                {submitLocked && (
                  <span className="text-xs text-ink-muted">
                    Submission opens on {opensAtLabel}
                  </span>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </form>
    </div>
  );
}

// A proof's verification state, shown under its field. Nothing until the
// department has looked at it (or before the first save creates the row).
function ProofStatusNote({ row }: { row: ProofRow | undefined }) {
  if (!row) return null;
  if (row.status === 'VERIFIED') {
    return (
      <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-emerald-700">
        <CheckCircle size={11} /> Verified
      </div>
    );
  }
  if (row.status === 'REJECTED') {
    return (
      <div className="mt-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] text-red-700">
        <span className="inline-flex items-center gap-1 font-semibold"><XCircle size={11} /> Rejected</span>
        {row.comment ? <> — {row.comment}</> : null}
        <div className="text-red-600">Replace this proof (remove it and upload or link a corrected one).</div>
      </div>
    );
  }
  if (row.status === 'NEEDS_MORE') {
    return (
      <div className="mt-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-700">
        <span className="inline-flex items-center gap-1 font-semibold"><AlertTriangle size={11} /> More proof needed</span>
        {row.comment ? <> — {row.comment}</> : null}
        <div className="text-amber-600">The proof is fine but incomplete. Add the rest (upload or link the remaining document) — you are not red-listed.</div>
      </div>
    );
  }
  return (
    <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-ink-muted">
      <Clock size={11} /> Pending verification
    </div>
  );
}
