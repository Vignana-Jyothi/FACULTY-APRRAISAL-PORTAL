import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  proofAssignmentApi, PROOF_TYPES, TYPE_LABELS,
  type MineResponse, type MineProof, type ProofType,
} from '../../api/proofAssignments';
import PageHeader from '../../components/PageHeader';
import Card from '../../components/Card';

const STATUS_CLS: Record<string, string> = {
  VERIFIED: 'text-emerald-700',
  REJECTED: 'text-red-600',
  PENDING: 'text-ink-muted',
};

type SortKey = 'faculty' | 'section' | 'item' | 'type' | 'status';
type SortDir = 'asc' | 'desc';

// A reviewer sees only the proofs their HoD assigned to them, with client-side
// search, filtering and sorting over that list.
export default function MyProofsPage() {
  const [data, setData] = useState<MineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<ProofType | null>(null);

  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | MineProof['status']>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ProofType>('ALL');
  const [sectionFilter, setSectionFilter] = useState<'ALL' | string>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('faculty');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  useEffect(() => {
    proofAssignmentApi.mine()
      .then(setData)
      .catch(() => toast.error('Failed to load your proofs'))
      .finally(() => setLoading(false));
  }, []);

  const proofs = useMemo(() => data?.proofs ?? [], [data]);
  const sections = useMemo(
    () => [...new Set(proofs.map((p) => p.section))].sort((a, b) => a.localeCompare(b)),
    [proofs],
  );
  const backupTypes = useMemo(() => PROOF_TYPES.filter((t) => proofs.some((p) => p.type === t)), [proofs]);

  const typeLabel = (p: MineProof) => (p.type ? TYPE_LABELS[p.type] : '');

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = proofs.filter((p) => {
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (typeFilter !== 'ALL' && p.type !== typeFilter) return false;
      if (sectionFilter !== 'ALL' && p.section !== sectionFilter) return false;
      if (needle) {
        const hay = `${p.faculty.name} ${p.faculty.employeeCode} ${p.item} ${p.section}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    const val = (p: MineProof): string =>
      sortKey === 'faculty' ? p.faculty.name
        : sortKey === 'type' ? typeLabel(p)
          : (p[sortKey] ?? '');
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const c = val(a).localeCompare(val(b), undefined, { numeric: true, sensitivity: 'base' });
      return c !== 0 ? c * dir : a.faculty.name.localeCompare(b.faculty.name);
    });
  }, [proofs, q, statusFilter, typeFilter, sectionFilter, sortKey, sortDir]);

  if (loading) return <div className="text-sm text-ink-muted">Loading...</div>;

  const toggleSort = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(k); setSortDir('asc'); }
  };
  const arrow = (k: SortKey) => (k === sortKey ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');

  const backup = async (t: ProofType) => {
    setDownloading(t);
    try {
      const blob = await proofAssignmentApi.backup(t);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${t.toLowerCase()}-backup.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Backup download failed');
    } finally {
      setDownloading(null);
    }
  };

  const selectCls = 'border border-surface-border rounded px-2 py-1.5 text-sm bg-surface-base focus:outline-none focus:ring-2 focus:ring-primary-500';
  const th = (k: SortKey, label: string) => (
    <th className="py-2 pr-3">
      <button type="button" onClick={() => toggleSort(k)} className="inline-flex items-center font-medium hover:text-ink-primary">
        {label}{arrow(k)}
      </button>
    </th>
  );

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Proofs to Review"
        subtitle={data ? `${visible.length} of ${proofs.length} proof(s) · ${data.year.label}` : undefined}
      />

      {proofs.length === 0 ? (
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
                placeholder="Search faculty, code, item…"
                className={`min-w-[220px] flex-1 ${selectCls}`}
              />
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as any)} className={selectCls}>
                <option value="ALL">All statuses</option>
                <option value="PENDING">Pending</option>
                <option value="VERIFIED">Verified</option>
                <option value="REJECTED">Rejected</option>
              </select>
              <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as any)} className={selectCls}>
                <option value="ALL">All types</option>
                {backupTypes.map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
              </select>
              <select value={sectionFilter} onChange={(e) => setSectionFilter(e.target.value)} className={selectCls}>
                <option value="ALL">All sections</option>
                {sections.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              {(q || statusFilter !== 'ALL' || typeFilter !== 'ALL' || sectionFilter !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => { setQ(''); setStatusFilter('ALL'); setTypeFilter('ALL'); setSectionFilter('ALL'); }}
                  className="px-3 py-1.5 rounded border border-surface-border text-sm text-ink-secondary hover:bg-surface-muted"
                >
                  Clear
                </button>
              )}
            </div>
          </Card>

          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-ink-muted border-b border-surface-border">
                    {th('faculty', 'Faculty')}
                    {th('section', 'Section')}
                    {th('item', 'Item')}
                    {th('type', 'Type')}
                    {th('status', 'Status')}
                  </tr>
                </thead>
                <tbody>
                  {visible.length === 0 ? (
                    <tr><td colSpan={5} className="py-6 text-center text-sm text-ink-muted">No proofs match these filters.</td></tr>
                  ) : visible.map((p) => (
                    <tr key={`${p.submissionId}::${p.url}`} className="border-b border-surface-border last:border-0">
                      <td className="py-2 pr-3">
                        <Link to={`/proofs/${p.submissionId}`} className="text-primary-600 hover:underline">
                          {p.faculty.name}
                        </Link>
                        <div className="text-xs text-ink-muted">{p.faculty.employeeCode}</div>
                      </td>
                      <td className="py-2 pr-3 text-ink-secondary">{p.section}</td>
                      <td className="py-2 pr-3 text-ink-secondary">{p.item}</td>
                      <td className="py-2 pr-3 text-ink-secondary">{p.type ? TYPE_LABELS[p.type] : '—'}</td>
                      <td className={`py-2 ${STATUS_CLS[p.status] ?? 'text-ink-muted'}`}>{p.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
