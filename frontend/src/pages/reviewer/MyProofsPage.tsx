import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ChevronDown, ChevronRight, BarChart2 } from 'lucide-react';
import {
  proofAssignmentApi, PROOF_TYPES, TYPE_LABELS,
  type MineResponse, type MineProof, type ProofType,
} from '../../api/proofAssignments';
import PageHeader from '../../components/PageHeader';
import Card from '../../components/Card';
import ProofVerificationPanel from '../../components/ProofVerificationPanel';

type SortKey = 'pending' | 'name' | 'name-desc';

// A reviewer's held proof types that have a report window, mapped to the
// drill-down route. Participation/consultancy have no analytics window, so a
// reviewer holding only those sees no report link.
const REPORT_TYPES: { type: ProofType; detail: string; label: string }[] = [
  { type: 'PUBLICATION', detail: 'publications', label: 'Publications' },
  { type: 'PATENT', detail: 'patents', label: 'Patents' },
  { type: 'PROJECT', detail: 'projects', label: 'Projects' },
];

interface FacultyGroup {
  id: string;
  name: string;
  code: string;
  submissionId: string;
  proofs: MineProof[];
  pending: number;
  verified: number;
}

// A reviewer works entirely from here: each faculty is a collapsed row; expand
// one to verify that faculty's assigned proofs inline (no page navigation).
export default function MyProofsPage() {
  const [data, setData] = useState<MineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<ProofType | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('pending');

  const load = useCallback(() => {
    return proofAssignmentApi.mine()
      .then(setData)
      .catch(() => toast.error('Failed to load your proofs'));
  }, []);

  useEffect(() => { load().finally(() => setLoading(false)); }, [load]);

  // Stable identity — ProofVerificationPanel keys its load effect on this, so a
  // fresh closure each render would re-fetch in a loop.
  const onPanelChanged = useCallback(() => { load(); }, [load]);

  const proofs = useMemo(() => data?.proofs ?? [], [data]);
  const backupTypes = useMemo(() => PROOF_TYPES.filter((t) => proofs.some((p) => p.type === t)), [proofs]);
  const reportLinks = useMemo(() => REPORT_TYPES.filter((r) => proofs.some((p) => p.type === r.type)), [proofs]);

  const groups = useMemo<FacultyGroup[]>(() => {
    const m = new Map<string, FacultyGroup>();
    for (const p of proofs) {
      let g = m.get(p.faculty.id);
      if (!g) {
        g = { id: p.faculty.id, name: p.faculty.name, code: p.faculty.employeeCode, submissionId: p.submissionId, proofs: [], pending: 0, verified: 0 };
        m.set(p.faculty.id, g);
      }
      g.proofs.push(p);
      if (p.status === 'PENDING') g.pending += 1;
      if (p.status === 'VERIFIED') g.verified += 1;
    }
    return [...m.values()];
  }, [proofs]);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = groups.filter((g) => !needle || `${g.name} ${g.code}`.toLowerCase().includes(needle));
    return [...list].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'name-desc') return b.name.localeCompare(a.name);
      // pending-first, then name
      if ((a.pending > 0) !== (b.pending > 0)) return a.pending > 0 ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [groups, q, sort]);

  if (loading) return <div className="text-sm text-ink-muted">Loading...</div>;

  const backup = async (t: ProofType) => {
    setDownloading(t);
    try {
      const blob = await proofAssignmentApi.backup(t);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `${t.toLowerCase()}-backup.zip`; a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Backup download failed');
    } finally {
      setDownloading(null);
    }
  };

  const selectCls = 'border border-surface-border rounded px-2 py-1.5 text-sm bg-surface-base focus:outline-none focus:ring-2 focus:ring-primary-500';

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Proofs to Review"
        subtitle={data ? `${groups.length} faculty · ${proofs.length} proof(s) · ${data.year.label}` : undefined}
      />

      {groups.length === 0 ? (
        <Card>
          <div className="text-sm text-ink-muted">
            No proofs assigned to you yet. Your HoD assigns proofs for you to review.
          </div>
        </Card>
      ) : (
        <>
          {backupTypes.length > 0 && (
            <Card className="mb-4">
              <div className="text-xs font-medium text-ink-secondary mb-2">Offline backup</div>
              <div className="flex flex-wrap gap-2">
                {backupTypes.map((t) => (
                  <button
                    key={t}
                    type="button"
                    disabled={downloading !== null}
                    onClick={() => backup(t)}
                    className="px-3 py-1.5 rounded border border-surface-border text-sm text-ink-secondary hover:bg-surface-muted disabled:opacity-50"
                  >
                    Download {TYPE_LABELS[t]} backup
                  </button>
                ))}
              </div>
            </Card>
          )}

          <Card className="mb-4">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search faculty by name or code…"
                className={`min-w-[220px] flex-1 ${selectCls}`}
              />
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className={selectCls}>
                <option value="pending">Pending first</option>
                <option value="name">Name A–Z</option>
                <option value="name-desc">Name Z–A</option>
              </select>
              {q && (
                <button type="button" onClick={() => setQ('')} className="px-3 py-1.5 rounded border border-surface-border text-sm text-ink-secondary hover:bg-surface-muted">
                  Clear
                </button>
              )}
            </div>
          </Card>

          <Card>
            {visible.length === 0 ? (
              <div className="py-4 text-center text-sm text-ink-muted">No faculty match your search.</div>
            ) : (
              <div className="divide-y divide-surface-border">
                {visible.map((g) => {
                  const open = openId === g.id;
                  return (
                    <div key={g.id}>
                      <button
                        type="button"
                        onClick={() => setOpenId(open ? null : g.id)}
                        className="w-full flex items-center gap-3 py-3 text-left hover:bg-surface-muted/50 px-1"
                      >
                        {open ? <ChevronDown size={16} className="text-ink-muted shrink-0" /> : <ChevronRight size={16} className="text-ink-muted shrink-0" />}
                        <span className="flex-1">
                          <span className="text-ink-primary font-medium">{g.name}</span>
                          <span className="ml-2 text-xs text-ink-muted">{g.code}</span>
                        </span>
                        <span className="text-xs text-ink-muted">{g.proofs.length} proof(s)</span>
                        {g.pending > 0 ? (
                          <span className="text-xs font-medium px-2 py-0.5 rounded border border-amber-200 bg-amber-50 text-amber-700">{g.pending} pending</span>
                        ) : (
                          <span className="text-xs font-medium px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700">all verified</span>
                        )}
                      </button>
                      {open && (
                        <div className="pb-4 pl-1">
                          <ProofVerificationPanel submissionId={g.submissionId} onChanged={onPanelChanged} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {reportLinks.length > 0 && (
            <Card className="mt-4">
              <div className="text-xs font-medium text-ink-secondary mb-1">Reports</div>
              <p className="text-xs text-ink-muted mb-3">
                Open the full report for the group(s) assigned to you — table, date/status
                filters, charts and Excel export. Back returns here.
              </p>
              <div className="flex flex-wrap gap-2">
                {reportLinks.map((r) => (
                  <Link
                    key={r.detail}
                    to={`/my-proofs/reports/${r.detail}`}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded border border-surface-border text-sm text-primary-700 hover:bg-surface-muted"
                  >
                    <BarChart2 size={14} /> View {r.label} report
                  </Link>
                ))}
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
