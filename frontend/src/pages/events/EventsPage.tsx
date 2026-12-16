import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, Pencil, Trash2, Download, X } from 'lucide-react';
import { eventApi } from '../../api/events';
import { userApi } from '../../api/users';
import { useAuthStore } from '../../store/authStore';
import PageHeader from '../../components/PageHeader';
import Card from '../../components/Card';
import SearchableSelect from '../../components/SearchableSelect';
import FileUpload from '../../components/FileUpload';
import { SkeletonTable } from '../../components/Skeleton';

const TYPE_LABELS: Record<string, string> = {
  FDP: 'FDP',
  GUEST_LECTURE: 'Guest Lecture',
  SEMINAR: 'Seminar',
  WORKSHOP: 'Workshop',
  INDUSTRY_VISIT: 'Industry Visit',
  HACKATHON: 'Hackathon',
  INDUCTION_PROGRAM: 'Induction Program',
  CODING_CONTEST: 'Coding Contest',
  PTM: 'PTM',
  CONFERENCE: 'Conference',
  OTHER: 'Other',
};
const SCOPE_LABELS: Record<string, string> = {
  INTERNATIONAL: 'International',
  NATIONAL: 'National',
  INSTITUTIONAL: 'Institutional',
  DEPARTMENTAL: 'Departmental',
};
// Legacy scopes from before the rename. New events never use them (not in the
// dropdowns), but old rows still carry them: map legacy -> new so editing an
// old event upgrades it on save, and label them for display.
const LEGACY_SCOPE_MAP: Record<string, string> = {
  INTER_COLLEGE: 'INSTITUTIONAL',
  INTRA_COLLEGE: 'DEPARTMENTAL',
};
const ALL_SCOPE_LABELS: Record<string, string> = {
  ...SCOPE_LABELS,
  INTER_COLLEGE: 'Institutional',
  INTRA_COLLEGE: 'Departmental',
};
const SUPPORT_LABELS: Record<string, string> = {
  FINANCIAL: 'Financial',
  TECHNICAL: 'Technical',
  INFRASTRUCTURE: 'Infrastructure',
  OTHER: 'Other',
};
const NATURE_EXAMPLES = [
  'Technical support',
  'Resource-person support',
  'Knowledge sharing',
  'Joint organization',
  'Infrastructure support',
];
const MAX_DAYS = 30;
interface DayReport {
  day: number;
  date: string;
  activities: string;
  sessionDetails: string;
  resourcePersons: string[];
  observations: string;
  photoUrls: string[];
}
const DOC_ACCEPT = '.pdf';
const addDays = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
// One section per programme day; keeps what was typed for days that still exist.
const syncDays = (existing: DayReport[], start: string, end: string): DayReport[] => {
  const n = durationDays(start, end);
  if (n === null || n > MAX_DAYS) return existing;
  return Array.from({ length: n }, (_, i) => ({
    ...(existing[i] ?? { activities: '', sessionDetails: '', resourcePersons: [''], observations: '', photoUrls: [] }),
    day: i + 1,
    date: addDays(start, i),
  }));
};
// Academic year "2025" = Jun 2025 – May 2026 (matches the server filter).
const yearOptions = () => {
  const now = new Date();
  const cur = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return Array.from({ length: 8 }, (_, i) => cur + 1 - i);
};
type Variant = 'academic' | 'industry' | 'induction' | 'others';
const eventVariant = (t: string): Variant =>
  t === 'INDUSTRY_VISIT' ? 'industry'
  : t === 'INDUCTION_PROGRAM' ? 'induction'
  : (t === 'OTHER' || t === 'PTM') ? 'others'
  : 'academic';
const EXTERNAL_SCOPES = ['INTERNATIONAL', 'NATIONAL', 'INSTITUTIONAL'];
const wholeNum = (v: string) => v === '' || /^\d+$/.test(v);
const durationDays = (s: string, e: string) => {
  if (!s || !e) return null;
  const d = Math.round((new Date(e).getTime() - new Date(s).getTime()) / 86400000) + 1;
  return d > 0 ? d : null;
};
const COLLAB_LABELS: Record<string, string> = {
  INDUSTRY: 'Industry',
  INSTITUTE: 'Institute',
  PROFESSIONAL_CHAPTER: 'Professional Chapter',
};
const REPORT_FIELDS: [string, string][] = [
  ['eventName', 'Event Name'],
  ['type', 'Type'],
  ['scope', 'Scope'],
  ['startDate', 'Start Date'],
  ['endDate', 'End Date'],
  ['description', 'Description'],
  ['coordinators', 'Coordinators'],
  ['venue', 'Venue'],
  ['audienceInternal', 'Participants (Internal)'],
  ['audienceOutsiders', 'Participants (External)'],
  ['audienceTotal', 'Participants (Total)'],
  ['leadCoordinator', 'Lead Coordinator'],
  ['targetAudienceType', 'Target Audience'],
  ['resourcePersons', 'Resource Persons'],
  ['brochureUrl', 'Brochure'],
  ['posterUrl', 'Poster'],
  ['studentGroup', 'Student Group'],
  ['contactName', 'Contact Person'],
  ['contactDesignation', 'Contact Designation'],
  ['contactDetails', 'Contact Details'],
  ['targetBatch', 'Target Batch'],
  ['studentCount', 'Student Count'],
  ['hasCollaboration', 'Collaboration'],
  ['collabType', 'Collaboration Type'],
  ['collaboratorName', 'Collaborator'],
  ['collabDepartment', 'Collaborator Dept/Unit'],
  ['collabContactName', 'Collaborator Contact'],
  ['collabContactDesignation', 'Collaborator Designation'],
  ['collabNature', 'Nature of Collaboration'],
  ['collabDetails', 'Collaboration Details'],
  ['collabDocUrl', 'Collaboration Document'],
  ['isSponsored', 'Sponsored'],
  ['sponsorOrg', 'Sponsoring Organization'],
  ['sponsorAmount', 'Sponsorship Amount (INR)'],
  ['sponsorType', 'Type of Support'],
  ['sponsorDetails', 'Sponsorship Details'],
  ['sponsorLetterUrl', 'Sponsorship Letter'],
  ['outcomes', 'Outcomes'],
];

const emptyForm = () => ({
  departmentId: '',
  eventName: '',
  type: '',
  typeOther: '',
  scope: '',
  startDate: '',
  endDate: '',
  description: '',
  outcomes: '',
  venue: '',
  coordinatorIds: [''] as string[],
  resourcePersons: [''] as string[],
  brochureUrl: null as string | null,
  posterUrl: null as string | null,
  targetAudienceType: '',
  studentGroup: '',
  contactName: '',
  contactDesignation: '',
  contactDetails: '',
  targetBatch: '',
  studentCount: '',
  audienceInternal: '',
  audienceOutsiders: '',
  hasCollaboration: false,
  collabType: '',
  collaboratorName: '',
  collabDepartment: '',
  collabContactName: '',
  collabContactDesignation: '',
  collabNature: '',
  collabDetails: '',
  collabDocUrl: null as string | null,
  isSponsored: false,
  sponsorOrg: '',
  sponsorAmount: '',
  sponsorType: '',
  sponsorDetails: '',
  sponsorLetterUrl: null as string | null,
  leadCoordinatorId: '',
  dayWiseReports: [] as DayReport[],
  scheduleFileUrl: null as string | null,
  photoUrls: [] as string[],
});

const fmtDate = (d?: string | null) => {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}-${m}-${y}`;
};

export default function EventsPage() {
  const { isDeptAdmin, hasRole } = useAuthStore();
  const authUser = useAuthStore((s) => s.user);
  const canManage = isDeptAdmin() || hasRole('HOD');
  // EVENT_ADMIN is the institute-wide events oversight role: it sees every
  // department (dept picker + Department column) and reports across all, but
  // does not enter/edit events (canManage stays the dept entry roles).
  const isCampus = hasRole('EVENT_ADMIN');
  const deptScoped = canManage && !isCampus;
  const myDeptId = authUser?.roles.find((r) => r.role === 'DEPT_ADMIN' || r.role === 'HOD')?.departmentId ?? '';

  const [events, setEvents] = useState<any[]>([]);
  const [depts, setDepts] = useState<any[]>([]);
  const [faculty, setFaculty] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState('');
  const [scopeFilter, setScopeFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [yearFilter, setYearFilter] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm());
  // Columns start unchecked — the user picks exactly what the report should carry.
  const [fields, setFields] = useState<Set<string>>(new Set<string>());
  const [downloading, setDownloading] = useState(false);

  const filterParams = () => {
    const p: any = {};
    if (typeFilter) p.type = typeFilter;
    if (scopeFilter) p.scope = scopeFilter;
    if (isCampus && deptFilter) p.dept = deptFilter;
    if (debouncedSearch.trim()) p.q = debouncedSearch.trim();
    if (yearFilter) p.year = yearFilter;
    return p;
  };

  const load = () => {
    setLoading(true);
    eventApi.list(filterParams())
      .then(setEvents)
      .catch(() => toast.error('Failed to load events'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => { load(); }, [typeFilter, scopeFilter, deptFilter, debouncedSearch, yearFilter]);
  useEffect(() => { userApi.listDepartments().then(setDepts).catch(() => {}); }, []);
  useEffect(() => {
    if (myDeptId) userApi.listUsers({ dept: myDeptId }).then(setFaculty).catch(() => {});
  }, [myDeptId]);

  const facultyName = (id: string) => {
    const u = faculty.find((f) => f.id === id);
    return u ? `${u.name}${u.employeeCode ? ` (${u.employeeCode})` : ''}` : id;
  };

  const openCreate = () => {
    setForm({ ...emptyForm(), departmentId: deptScoped ? myDeptId : '' });
    setEditId(null);
    setShowForm(true);
  };

  const openEdit = (ev: any) => {
    setForm({
      departmentId: ev.departmentId,
      eventName: ev.eventName ?? '',
      type: ev.type ?? '',
      typeOther: ev.typeOther ?? '',
      scope: LEGACY_SCOPE_MAP[ev.scope] ?? ev.scope ?? '',
      startDate: ev.startDate ? ev.startDate.slice(0, 10) : '',
      endDate: ev.endDate ? ev.endDate.slice(0, 10) : '',
      description: ev.description ?? '',
      outcomes: ev.outcomes ?? '',
      venue: ev.venue ?? '',
      coordinatorIds: ev.coordinatorIds?.length ? [...ev.coordinatorIds] : [''],
      resourcePersons: ev.resourcePersons?.length ? [...ev.resourcePersons] : [''],
      brochureUrl: ev.brochureUrl ?? null,
      posterUrl: ev.posterUrl ?? null,
      targetAudienceType: ev.targetAudienceType ?? '',
      studentGroup: ev.studentGroup ?? '',
      contactName: ev.contactName ?? '',
      contactDesignation: ev.contactDesignation ?? '',
      contactDetails: ev.contactDetails ?? '',
      targetBatch: ev.targetBatch ?? '',
      studentCount: ev.studentCount != null ? String(ev.studentCount) : '',
      audienceInternal: ev.audienceInternal != null ? String(ev.audienceInternal) : '',
      audienceOutsiders: ev.audienceOutsiders != null ? String(ev.audienceOutsiders) : '',
      hasCollaboration: !!ev.hasCollaboration,
      collabType: ev.collabType ?? '',
      collaboratorName: ev.collaboratorName ?? '',
      collabDepartment: ev.collabDepartment ?? '',
      collabContactName: ev.collabContactName ?? '',
      collabContactDesignation: ev.collabContactDesignation ?? '',
      collabNature: ev.collabNature ?? '',
      collabDetails: ev.collabDetails ?? '',
      collabDocUrl: ev.collabDocUrl ?? null,
      isSponsored: !!ev.isSponsored,
      sponsorOrg: ev.sponsorOrg ?? '',
      sponsorAmount: ev.sponsorAmount != null ? String(ev.sponsorAmount) : '',
      sponsorType: ev.sponsorType ?? '',
      sponsorDetails: ev.sponsorDetails ?? '',
      sponsorLetterUrl: ev.sponsorLetterUrl ?? null,
      leadCoordinatorId: ev.leadCoordinatorId ?? '',
      dayWiseReports: Array.isArray(ev.dayWiseReports)
        ? ev.dayWiseReports.map((r: any) => ({ ...r, resourcePersons: r.resourcePersons?.length ? r.resourcePersons : [''], photoUrls: r.photoUrls ?? [] }))
        : [],
      scheduleFileUrl: ev.scheduleFileUrl ?? null,
      photoUrls: ev.photoUrls ?? [],
    });
    setEditId(ev.id);
    setShowForm(true);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = (v: string) => (v === '' ? null : Number(v));
    const vr = eventVariant(form.type);
    const ac = vr === 'academic';
    if (ac && (!form.eventName.trim() || !form.startDate || !form.endDate || !form.venue.trim())) {
      toast.error('Event title, from date, to date and venue are required'); return;
    }
    if (form.startDate && form.endDate && form.endDate < form.startDate) {
      toast.error('To date must be on or after the from date'); return;
    }
    if (!wholeNum(form.audienceInternal) || !wholeNum(form.audienceOutsiders) || !wholeNum(form.studentCount)) {
      toast.error('Participant counts must be non-negative whole numbers'); return;
    }
    const chosen = form.coordinatorIds.filter(Boolean);
    if (new Set(chosen).size !== chosen.length) { toast.error('The same faculty member is selected twice'); return; }
    if (ac && form.isSponsored && form.sponsorAmount !== '' && !(Number(form.sponsorAmount) >= 0)) {
      toast.error('Sponsorship amount cannot be negative'); return;
    }
    if (vr === 'induction') {
      const n = durationDays(form.startDate, form.endDate);
      if (n !== null && n > MAX_DAYS) { toast.error(`Induction programme can span at most ${MAX_DAYS} days`); return; }
    }
    const collab = ac && form.hasCollaboration;
    const spons = ac && form.isSponsored;
    const payload: any = {
      eventName: form.eventName.trim(),
      type: form.type,
      typeOther: form.type === 'OTHER' ? (form.typeOther || null) : null,
      scope: form.scope || null,
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      description: form.description,
      outcomes: form.outcomes,
      venue: form.venue,
      coordinatorIds: form.coordinatorIds.filter(Boolean),
      resourcePersons: form.resourcePersons.map((s) => s.trim()).filter(Boolean),
      brochureUrl: form.brochureUrl,
      posterUrl: form.posterUrl,
      targetAudienceType: form.targetAudienceType,
      studentGroup: form.studentGroup,
      contactName: form.contactName,
      contactDesignation: form.contactDesignation,
      contactDetails: form.contactDetails,
      targetBatch: form.targetBatch,
      studentCount: num(form.studentCount),
      audienceInternal: num(form.audienceInternal),
      audienceOutsiders: ac && form.scope === 'DEPARTMENTAL' ? null : num(form.audienceOutsiders),
      hasCollaboration: form.hasCollaboration,
      collabType: collab ? form.collabType || null : null,
      collaboratorName: collab ? form.collaboratorName : null,
      collabDepartment: collab ? form.collabDepartment : null,
      collabContactName: collab ? form.collabContactName : null,
      collabContactDesignation: collab ? form.collabContactDesignation : null,
      collabNature: collab ? form.collabNature : null,
      collabDetails: collab ? form.collabDetails : null,
      collabDocUrl: collab ? form.collabDocUrl : null,
      isSponsored: spons,
      sponsorOrg: spons ? form.sponsorOrg : null,
      sponsorAmount: spons ? num(form.sponsorAmount) : null,
      sponsorType: spons ? form.sponsorType || null : null,
      sponsorDetails: spons ? form.sponsorDetails : null,
      sponsorLetterUrl: spons ? form.sponsorLetterUrl : null,
      leadCoordinatorId: chosen.includes(form.leadCoordinatorId) ? form.leadCoordinatorId : null,
      dayWiseReports: vr === 'induction'
        ? form.dayWiseReports.map((r) => ({ ...r, resourcePersons: r.resourcePersons.map((x) => x.trim()).filter(Boolean) }))
        : null,
      scheduleFileUrl: form.scheduleFileUrl,
      photoUrls: form.photoUrls,
    };
    try {
      if (editId) {
        await eventApi.update(editId, payload);
        toast.success('Event updated');
      } else {
        await eventApi.create({ ...payload, departmentId: form.departmentId });
        toast.success('Event created');
      }
      setShowForm(false);
      load();
    } catch (err: any) {
      toast.error(err.response?.data?.error ?? 'Failed');
    }
  };

  const remove = async (ev: any) => {
    if (!confirm(`Delete event "${ev.eventName}"? This cannot be undone.`)) return;
    try {
      await eventApi.remove(ev.id);
      toast.success('Event deleted');
      load();
    } catch (err: any) {
      toast.error(err.response?.data?.error ?? 'Failed');
    }
  };

  const toggleField = (k: string) =>
    setFields((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  // Consolidated report period (counts by event type for a date range).
  const [conFrom, setConFrom] = useState('');
  const [conTo, setConTo] = useState('');
  const saveBlob = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  };
  const downloadConsolidated = async () => {
    if (!conFrom || !conTo) { toast.error('Pick both From and To dates'); return; }
    if (conTo < conFrom) { toast.error('To date must be on or after From date'); return; }
    setDownloading(true);
    try {
      // Ticked columns are optional here — they only add a detail section.
      const params = { ...filterParams(), from: conFrom, to: conTo, fields: [...fields].join(',') };
      saveBlob(await eventApi.reportConsolidated(params), 'events-consolidated.xlsx');
    } catch {
      toast.error('Download failed');
    } finally {
      setDownloading(false);
    }
  };

  const download = async (kind: 'excel' | 'pdf' | 'summary') => {
    // The summary PDF has a fixed layout and ignores the column picker.
    if (kind !== 'summary' && fields.size === 0) { toast.error('Select at least one field'); return; }
    setDownloading(true);
    try {
      const params = kind === 'summary' ? filterParams() : { ...filterParams(), fields: [...fields].join(',') };
      const blob = kind === 'excel'
        ? await eventApi.reportExcel(params)
        : kind === 'summary'
          ? await eventApi.reportSummaryPdf(params)
          : await eventApi.reportPdf(params);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = kind === 'excel' ? 'dept-events.xlsx' : kind === 'summary' ? 'dept-events-summary.pdf' : 'dept-events.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error('Download failed');
    } finally {
      setDownloading(false);
    }
  };

  const canEditRow = (ev: any) => canManage && (isCampus || ev.departmentId === myDeptId);

  const inputCls = "w-full border border-surface-border rounded px-3 py-2 text-sm bg-surface-base focus:outline-none focus:ring-2 focus:ring-primary-500";
  const labelCls = "block text-xs font-medium text-ink-secondary mb-1";
  const selectCls = "border border-surface-border rounded px-3 py-2 text-sm bg-surface-base focus:outline-none focus:ring-2 focus:ring-primary-500";
  const btnSecondary = "flex items-center gap-2 border border-surface-border bg-surface-card text-ink-primary px-4 py-2 rounded text-sm font-medium hover:bg-surface-muted disabled:opacity-50";

  const v = eventVariant(form.type);
  const dateRangeBad = !!form.startDate && !!form.endDate && form.endDate < form.startDate;
  const durDays = durationDays(form.startDate, form.endDate);
  const showExternal = EXTERNAL_SCOPES.includes(form.scope);
  const totalParticipants = (Number(form.audienceInternal) || 0) + (showExternal ? Number(form.audienceOutsiders) || 0 : 0);
  const setStart = (start: string) => setForm((f) => {
    const end = f.endDate && start && f.endDate < start ? '' : f.endDate; // force To date to be re-picked
    return { ...f, startDate: start, endDate: end, dayWiseReports: v === 'induction' ? syncDays(f.dayWiseReports, start, end) : f.dayWiseReports };
  });
  const setEnd = (end: string) => setForm((f) => ({
    ...f, endDate: end, dayWiseReports: v === 'induction' ? syncDays(f.dayWiseReports, f.startDate, end) : f.dayWiseReports,
  }));
  const setDay = (i: number, patch: Partial<DayReport>) =>
    setForm((f) => ({ ...f, dayWiseReports: f.dayWiseReports.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  const removeCoordinator = (i: number) => setForm((f) => {
    const next = f.coordinatorIds.length > 1 ? f.coordinatorIds.filter((_, j) => j !== i) : [''];
    return { ...f, coordinatorIds: next, leadCoordinatorId: next.includes(f.leadCoordinatorId) ? f.leadCoordinatorId : '' };
  });

  return (
    <div>
      <PageHeader
        title="Department Events"
        help="Record department events (FDPs, workshops, guest lectures…) and download reports."
        breadcrumbs={[{ label: 'Events' }]}
        actions={canManage ? (
          <button onClick={openCreate} className="flex items-center gap-2 bg-primary-600 text-white px-4 py-2 rounded text-sm font-medium hover:bg-primary-700">
            <Plus size={16} /> New Event
          </button>
        ) : undefined}
      />

      <div className="flex items-center gap-3 mb-4 flex-wrap">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by event title"
          className={`${selectCls} w-56`}
        />
        <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} className={selectCls} title="Filter by academic year">
          <option value="">All academic years</option>
          {yearOptions().map((y) => <option key={y} value={String(y)}>{y}-{String(y + 1).slice(2)}</option>)}
        </select>
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={selectCls} title="Filter by type">
          <option value="">All types</option>
          {Object.entries(TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)} className={selectCls} title="Filter by scope">
          <option value="">All scopes</option>
          {Object.entries(SCOPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {isCampus && (
          <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} className={selectCls} title="Filter by department">
            <option value="">All departments</option>
            {depts.map((d) => <option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}
          </select>
        )}
        {(typeFilter || scopeFilter || deptFilter || search || yearFilter) && (
          <button
            onClick={() => { setTypeFilter(''); setScopeFilter(''); setDeptFilter(''); setSearch(''); setYearFilter(''); }}
            className="text-xs text-primary-600 hover:underline whitespace-nowrap"
          >
            Clear filters
          </button>
        )}
      </div>

      <Card padding="none" className="mb-4">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-primary-700 text-white text-xs">
              <th className="text-left px-4 py-2.5 font-medium">Event Name</th>
              <th className="text-left px-4 py-2.5 font-medium">Type</th>
              <th className="text-left px-4 py-2.5 font-medium">Scope</th>
              <th className="text-left px-4 py-2.5 font-medium">Period</th>
              <th className="text-left px-4 py-2.5 font-medium">Venue</th>
              {isCampus && <th className="text-left px-4 py-2.5 font-medium">Department</th>}
              <th className="text-left px-4 py-2.5 font-medium">Coordinators</th>
              <th className="px-4 py-2.5"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-border">
            {events.map((ev, i) => (
              <tr key={ev.id} className={i % 2 === 1 ? 'bg-surface-muted/50' : ''}>
                <td className="px-4 py-2.5 font-medium text-ink-primary">{ev.eventName}</td>
                <td className="px-4 py-2.5 text-ink-muted">{ev.type === 'OTHER' ? (ev.typeOther || 'Other') : (TYPE_LABELS[ev.type] ?? ev.type)}</td>
                <td className="px-4 py-2.5 text-ink-muted">{ev.scope ? ALL_SCOPE_LABELS[ev.scope] ?? ev.scope : '—'}</td>
                <td className="px-4 py-2.5 text-ink-muted whitespace-nowrap">{fmtDate(ev.startDate)}{ev.endDate ? ` – ${fmtDate(ev.endDate)}` : ''}</td>
                <td className="px-4 py-2.5 text-ink-muted">{ev.venue || '—'}</td>
                {isCampus && <td className="px-4 py-2.5 text-ink-muted">{ev.department?.code ?? '—'}</td>}
                <td className="px-4 py-2.5 text-ink-muted">{ev.coordinatorIds?.length ? ev.coordinatorIds.map(facultyName).join(', ') : '—'}</td>
                <td className="px-4 py-2.5">
                  {canEditRow(ev) && (
                    <div className="flex items-center gap-3">
                      <button onClick={() => openEdit(ev)} className="flex items-center gap-1 text-xs text-primary-600 hover:underline font-medium">
                        <Pencil size={11} /> Edit
                      </button>
                      <button onClick={() => remove(ev)} className="flex items-center gap-1 text-xs text-danger-500 hover:text-red-700">
                        <Trash2 size={11} /> Delete
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {!loading && events.length === 0 && (
              <tr><td colSpan={8} className="px-4 py-6 text-center text-ink-muted">No events found.</td></tr>
            )}
          </tbody>
        </table>
        {loading && events.length === 0 && (
          <div className="p-2"><SkeletonTable rows={6} cols={7} /></div>
        )}
      </Card>

      <Card>
        <h2 className="text-sm font-semibold text-ink-primary mb-3 pb-2 border-b border-accent-500/30 font-serif">Report</h2>
        <p className="text-xs text-ink-muted mb-2">Choose the columns to include. The current filters apply.</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
          {REPORT_FIELDS.map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
              <input type="checkbox" className="cursor-pointer accent-accent-500" checked={fields.has(k)} onChange={() => toggleField(k)} />
              {label}
            </label>
          ))}
        </div>
        <div className="flex gap-2">
          <button onClick={() => download('excel')} disabled={downloading} className={btnSecondary}>
            <Download size={14} /> Download Excel
          </button>
          <button onClick={() => download('pdf')} disabled={downloading} className={btnSecondary}>
            <Download size={14} /> Download PDF
          </button>
          <button onClick={() => download('summary')} disabled={downloading} className={btnSecondary}>
            <Download size={14} /> Summary PDF
          </button>
        </div>

        <div className="mt-4 pt-3 border-t border-surface-border">
          <h3 className="text-xs font-semibold text-ink-primary mb-1">Consolidated Report</h3>
          <p className="text-xs text-ink-muted mb-2">
            Counts by event type{isCampus ? ', broken down department-wise,' : ''} for the chosen period.
            Tick columns above to also append the matching event details.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className={labelCls}>From</label>
              <input type="date" value={conFrom} onChange={(e) => setConFrom(e.target.value)} className={selectCls} />
            </div>
            <div>
              <label className={labelCls}>To</label>
              <input type="date" min={conFrom || undefined} value={conTo} onChange={(e) => setConTo(e.target.value)} className={selectCls} />
            </div>
            <button onClick={downloadConsolidated} disabled={downloading} className={btnSecondary}>
              <Download size={14} /> Consolidated Report
            </button>
          </div>
        </div>
      </Card>

      {showForm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setShowForm(false)}>
          <div className="bg-surface-card rounded-md max-w-3xl w-full max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-surface-border bg-primary-700 text-white rounded-t-md">
              <h2 className="font-bold font-serif flex items-center gap-2">
                {editId ? <><Pencil size={16} /> Edit Event</> : <><Plus size={16} /> New Event</>}
              </h2>
              <button onClick={() => setShowForm(false)} className="text-white/70 hover:text-white text-lg leading-none">×</button>
            </div>
            <form onSubmit={save} className="p-5 grid grid-cols-2 gap-3 overflow-y-auto">
              <div className="col-span-2">
                <label className={labelCls}>{v === 'industry' ? 'Industry Name' : v === 'induction' ? 'Programme Title' : 'Event Title'}</label>
                <input required value={form.eventName} onChange={(e) => setForm({ ...form, eventName: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Type</label>
                <select required value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className={`${inputCls}`}>
                  <option value="">— Select Type —</option>
                  {Object.entries(TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              {form.type === 'OTHER' && (
                <div className="col-span-2">
                  <label className={labelCls}>Specify Type</label>
                  <input required value={form.typeOther} onChange={(e) => setForm({ ...form, typeOther: e.target.value })} className={inputCls} />
                </div>
              )}
              {v === 'academic' && (
                <div>
                  <label className={labelCls}>Scope</label>
                  <select value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} className={inputCls}>
                    <option value="">— Select Scope —</option>
                    {Object.entries(SCOPE_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                </div>
              )}

              {(v === 'academic' || v === 'induction') ? (
                <>
                  <div>
                    <label className={labelCls}>From Date{v === 'academic' ? ' *' : ''}</label>
                    <input type="date" required={v === 'academic'} value={form.startDate} onChange={(e) => setStart(e.target.value)} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>To Date{v === 'academic' ? ' *' : ''}</label>
                    <input type="date" required={v === 'academic'} min={form.startDate || undefined} value={form.endDate} onChange={(e) => setEnd(e.target.value)} className={inputCls} />
                  </div>
                  {dateRangeBad && (
                    <div className="col-span-2 text-xs text-danger-500">To date must be on or after the from date.</div>
                  )}
                  {!dateRangeBad && durDays !== null && (
                    <div className="col-span-2 text-xs text-ink-muted">
                      Duration: {durDays} day(s)
                    </div>
                  )}
                </>
              ) : (
                <div>
                  <label className={labelCls}>{v === 'industry' ? 'Date of Visit' : 'Event Date'}</label>
                  <input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className={inputCls} />
                </div>
              )}

              {(v === 'academic' || v === 'others') && (
                <div className="col-span-2">
                  <label className={labelCls}>Venue{v === 'academic' ? ' *' : ''}</label>
                  <input required={v === 'academic'} value={form.venue} onChange={(e) => setForm({ ...form, venue: e.target.value })} className={inputCls} />
                </div>
              )}

              {v === 'academic' && (
                <>
                  <div className="col-span-2">
                    <label className={labelCls}>Target Audience</label>
                    <input value={form.targetAudienceType} onChange={(e) => setForm({ ...form, targetAudienceType: e.target.value })} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Participants — Internal</label>
                    <input type="number" min={0} step={1} value={form.audienceInternal} onChange={(e) => setForm({ ...form, audienceInternal: e.target.value })} className={inputCls} />
                  </div>
                  {showExternal && (
                    <div>
                      <label className={labelCls}>Participants — External</label>
                      <input type="number" min={0} step={1} value={form.audienceOutsiders} onChange={(e) => setForm({ ...form, audienceOutsiders: e.target.value })} className={inputCls} />
                    </div>
                  )}
                  <div>
                    <label className={labelCls}>Participants — Total</label>
                    <input readOnly value={totalParticipants} className={`${inputCls} bg-surface-muted`} />
                  </div>

                  <div className="col-span-2">
                    <label className="flex items-center gap-2 text-sm text-ink-secondary cursor-pointer">
                      <input
                        type="checkbox"
                        className="cursor-pointer accent-accent-500"
                        checked={form.hasCollaboration}
                        onChange={(e) => setForm({ ...form, hasCollaboration: e.target.checked })}
                      />
                      Event conducted in collaboration
                    </label>
                  </div>
                  {form.hasCollaboration && (
                    <>
                      <div>
                        <label className={labelCls}>Collaboration Type</label>
                        <select value={form.collabType} onChange={(e) => setForm({ ...form, collabType: e.target.value })} className={inputCls}>
                          <option value="">— Select —</option>
                          {Object.entries(COLLAB_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className={labelCls}>Collaborating Institution / Organization</label>
                        <input value={form.collaboratorName} onChange={(e) => setForm({ ...form, collaboratorName: e.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Department / Unit</label>
                        <input value={form.collabDepartment} onChange={(e) => setForm({ ...form, collabDepartment: e.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Contact Person</label>
                        <input value={form.collabContactName} onChange={(e) => setForm({ ...form, collabContactName: e.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Contact Designation</label>
                        <input value={form.collabContactDesignation} onChange={(e) => setForm({ ...form, collabContactDesignation: e.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Nature of Collaboration</label>
                        <input list="collab-nature-examples" value={form.collabNature} onChange={(e) => setForm({ ...form, collabNature: e.target.value })} className={inputCls} />
                        <datalist id="collab-nature-examples">
                          {NATURE_EXAMPLES.map((n) => <option key={n} value={n} />)}
                        </datalist>
                      </div>
                      <div className="col-span-2">
                        <label className={labelCls}>Collaboration Details</label>
                        <textarea rows={3} value={form.collabDetails} onChange={(e) => setForm({ ...form, collabDetails: e.target.value })} className={inputCls} />
                      </div>
                      <div className="col-span-2">
                        <label className={labelCls}>Collaboration Document (MoU / agreement / letter)</label>
                        <FileUpload
                          value={form.collabDocUrl}
                          onChange={(url) => setForm({ ...form, collabDocUrl: url })}
                          accept={DOC_ACCEPT}
                          label="Upload document"
                        />
                      </div>
                    </>
                  )}

                  <div className="col-span-2">
                    <label className="flex items-center gap-2 text-sm text-ink-secondary cursor-pointer">
                      <input
                        type="checkbox"
                        className="cursor-pointer accent-accent-500"
                        checked={form.isSponsored}
                        onChange={(e) => setForm({ ...form, isSponsored: e.target.checked })}
                      />
                      Event is sponsored / funded
                    </label>
                  </div>
                  {form.isSponsored && (
                    <>
                      <div>
                        <label className={labelCls}>Sponsoring Organization</label>
                        <input value={form.sponsorOrg} onChange={(e) => setForm({ ...form, sponsorOrg: e.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Sponsorship Amount (₹)</label>
                        <input type="number" min={0} step="any" value={form.sponsorAmount} onChange={(e) => setForm({ ...form, sponsorAmount: e.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Type of Support</label>
                        <select value={form.sponsorType} onChange={(e) => setForm({ ...form, sponsorType: e.target.value })} className={inputCls}>
                          <option value="">— Select —</option>
                          {Object.entries(SUPPORT_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                        </select>
                      </div>
                      <div className="col-span-2">
                        <label className={labelCls}>Sponsorship Details</label>
                        <textarea rows={3} value={form.sponsorDetails} onChange={(e) => setForm({ ...form, sponsorDetails: e.target.value })} className={inputCls} />
                      </div>
                      <div className="col-span-2">
                        <label className={labelCls}>Sponsorship Letter</label>
                        <FileUpload
                          value={form.sponsorLetterUrl}
                          onChange={(url) => setForm({ ...form, sponsorLetterUrl: url })}
                          accept={DOC_ACCEPT}
                          label="Upload letter"
                        />
                      </div>
                    </>
                  )}
                </>
              )}

              {(v === 'academic' || v === 'others') && (
                <div className="col-span-2">
                  <label className={labelCls}>Resource Persons</label>
                  <div className="space-y-2">
                    {form.resourcePersons.map((c, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <input
                          value={c}
                          onChange={(e) => setForm({ ...form, resourcePersons: form.resourcePersons.map((x, j) => (j === i ? e.target.value : x)) })}
                          placeholder="Resource person name"
                          className={inputCls}
                        />
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, resourcePersons: form.resourcePersons.length > 1 ? form.resourcePersons.filter((_, j) => j !== i) : [''] })}
                          className="text-danger-500 hover:text-red-700 shrink-0"
                          title="Remove"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, resourcePersons: [...form.resourcePersons, ''] })}
                      className="text-xs text-primary-600 hover:underline font-medium"
                    >
                      + Add Resource Person
                    </button>
                  </div>
                </div>
              )}

              {v === 'academic' && (
                <>
                  <div className="col-span-2">
                    <label className={labelCls}>Brochure</label>
                    <FileUpload
                      value={form.brochureUrl}
                      onChange={(url) => setForm({ ...form, brochureUrl: url })}
                      label="Upload brochure"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className={labelCls}>Poster</label>
                    <FileUpload
                      value={form.posterUrl}
                      onChange={(url) => setForm({ ...form, posterUrl: url })}
                      label="Upload poster"
                    />
                  </div>
                </>
              )}

              {(v === 'academic' || v === 'induction') && (
                <div className="col-span-2">
                  <label className={labelCls}>Schedule</label>
                  <FileUpload
                    value={form.scheduleFileUrl}
                    onChange={(url) => setForm({ ...form, scheduleFileUrl: url })}
                    label="Upload schedule"
                  />
                </div>
              )}

              {v === 'industry' && (
                <>
                  <div className="col-span-2">
                    <label className={labelCls}>Student Group</label>
                    <input value={form.studentGroup} onChange={(e) => setForm({ ...form, studentGroup: e.target.value })} placeholder="e.g. III B.Tech CSE-A, 60 students" className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Contact Name</label>
                    <input value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Designation</label>
                    <input value={form.contactDesignation} onChange={(e) => setForm({ ...form, contactDesignation: e.target.value })} className={inputCls} />
                  </div>
                  <div className="col-span-2">
                    <label className={labelCls}>Contact Details</label>
                    <input value={form.contactDetails} onChange={(e) => setForm({ ...form, contactDetails: e.target.value })} className={inputCls} />
                  </div>
                </>
              )}

              {v === 'induction' && (
                <>
                  <div>
                    <label className={labelCls}>Target Batch</label>
                    <input value={form.targetBatch} onChange={(e) => setForm({ ...form, targetBatch: e.target.value })} placeholder="e.g. 2025 freshman batch" className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Student Count</label>
                    <input type="number" min={0} value={form.studentCount} onChange={(e) => setForm({ ...form, studentCount: e.target.value })} className={inputCls} />
                  </div>
                </>
              )}

              <div className="col-span-2">
                <label className={labelCls}>Coordinators</label>
                <div className="space-y-2">
                  {form.coordinatorIds.map((c, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <SearchableSelect
                        value={c}
                        onChange={(v) => setForm({ ...form, coordinatorIds: form.coordinatorIds.map((x, j) => (j === i ? v : x)) })}
                        // Hide coordinators already picked in another row (keep the
                        // current row's own value) so the same person is not added twice.
                        options={faculty
                          .filter((f) => f.id === c || !form.coordinatorIds.includes(f.id))
                          .map((f) => ({ value: f.id, label: `${f.name} (${f.employeeCode})` }))}
                        placeholder="— Select Coordinator —"
                        emptyText="No faculty match"
                        aria-label="Select coordinator"
                        className="flex-1"
                      />
                      <label className="flex items-center gap-1 text-xs text-ink-secondary shrink-0 cursor-pointer" title="Lead / primary coordinator">
                        <input
                          type="radio"
                          name="leadCoordinator"
                          className="accent-accent-500"
                          disabled={!c}
                          checked={!!c && form.leadCoordinatorId === c}
                          onChange={() => setForm({ ...form, leadCoordinatorId: c })}
                        />
                        Lead
                      </label>
                      <button
                        type="button"
                        onClick={() => removeCoordinator(i)}
                        className="text-danger-500 hover:text-red-700 shrink-0"
                        title="Remove"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, coordinatorIds: [...form.coordinatorIds, ''] })}
                    className="text-xs text-primary-600 hover:underline font-medium"
                  >
                    + Add Coordinator
                  </button>
                </div>
              </div>

              {v === 'induction' && (
                <div className="col-span-2 space-y-3">
                  <label className={labelCls}>Day-wise Programme Reports</label>
                  {durDays !== null && durDays > MAX_DAYS && (
                    <div className="text-xs text-danger-500">Day-wise reports support at most {MAX_DAYS} days; shorten the date range.</div>
                  )}
                  {form.dayWiseReports.length === 0 && (
                    <div className="text-xs text-ink-muted">Pick the From and To dates to generate one report per day.</div>
                  )}
                  {form.dayWiseReports.map((r, i) => (
                    <div key={r.day} className="border border-surface-border rounded p-3 space-y-2">
                      <div className="text-xs font-semibold text-ink-primary">Day {r.day} — {fmtDate(r.date)}</div>
                      <div>
                        <label className={labelCls}>Activities conducted</label>
                        <textarea rows={2} value={r.activities} onChange={(e) => setDay(i, { activities: e.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Session details</label>
                        <textarea rows={2} value={r.sessionDetails} onChange={(e) => setDay(i, { sessionDetails: e.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Resource persons</label>
                        <div className="space-y-2">
                          {r.resourcePersons.map((rp, k) => (
                            <div key={k} className="flex items-center gap-2">
                              <input
                                value={rp}
                                onChange={(e) => setDay(i, { resourcePersons: r.resourcePersons.map((x, j) => (j === k ? e.target.value : x)) })}
                                placeholder="Resource person name"
                                className={inputCls}
                              />
                              <button
                                type="button"
                                onClick={() => setDay(i, { resourcePersons: r.resourcePersons.length > 1 ? r.resourcePersons.filter((_, j) => j !== k) : [''] })}
                                className="text-danger-500 hover:text-red-700 shrink-0"
                                title="Remove"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          ))}
                          <button type="button" onClick={() => setDay(i, { resourcePersons: [...r.resourcePersons, ''] })} className="text-xs text-primary-600 hover:underline font-medium">
                            + Add Resource Person
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className={labelCls}>Observations</label>
                        <textarea rows={2} value={r.observations} onChange={(e) => setDay(i, { observations: e.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Photographs</label>
                        <div className="space-y-2">
                          {r.photoUrls.map((u, k) => (
                            <FileUpload
                              key={u}
                              value={u}
                              onChange={(url) => setForm((f) => ({
                                ...f,
                                dayWiseReports: f.dayWiseReports.map((x, j) => (j !== i ? x : {
                                  ...x,
                                  photoUrls: url ? x.photoUrls.map((y, m) => (m === k ? url : y)) : x.photoUrls.filter((_, m) => m !== k),
                                })),
                              }))}
                            />
                          ))}
                          <FileUpload
                            key={`new-${i}-${r.photoUrls.length}`}
                            value={null}
                            label="Upload photo"
                            accept=".pdf"
                            onChange={(url) => {
                              if (url) setForm((f) => ({
                                ...f,
                                dayWiseReports: f.dayWiseReports.map((x, j) => (j === i ? { ...x, photoUrls: [...x.photoUrls, url] } : x)),
                              }));
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {v === 'academic' && (
                <div className="col-span-2">
                  <label className={labelCls}>Description</label>
                  <textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputCls} />
                </div>
              )}
              <div className="col-span-2">
                <label className={labelCls}>{v === 'industry' ? 'Visit Outcomes' : v === 'others' ? 'Brief Summary' : 'Outcomes'}</label>
                <textarea rows={3} value={form.outcomes} onChange={(e) => setForm({ ...form, outcomes: e.target.value })} className={inputCls} />
              </div>

              <div className="col-span-2">
                <label className={labelCls}>Photos (up to 2)</label>
                <div className="space-y-2">
                  {form.photoUrls.map((u, i) => (
                    <FileUpload
                      key={u}
                      value={u}
                      onChange={(url) => setForm((f) => ({
                        ...f,
                        photoUrls: url ? f.photoUrls.map((x, j) => (j === i ? url : x)) : f.photoUrls.filter((_, j) => j !== i),
                      }))}
                    />
                  ))}
                  {form.photoUrls.length < 2 && (
                    <FileUpload
                      key={`new-${form.photoUrls.length}`}
                      value={null}
                      label="Upload photo"
                      accept=".pdf"
                      onChange={(url) => { if (url) setForm((f) => ({ ...f, photoUrls: [...f.photoUrls, url].slice(0, 2) })); }}
                    />
                  )}
                </div>
              </div>

              <div className="col-span-2 flex gap-2 justify-end pt-2">
                <button type="button" onClick={() => setShowForm(false)} className="text-sm text-ink-secondary px-4 py-2 border border-surface-border rounded hover:bg-surface-muted">Cancel</button>
                <button type="submit" className="text-sm bg-primary-600 text-white px-4 py-2 rounded hover:bg-primary-700">{editId ? 'Save' : 'Create'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
