import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { AlertTriangle, CheckCircle2, Eye, Search } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import Card from '../../components/Card';
import { verificationApi, type RedListRow } from '../../api/verification';

export default function RedListPage() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<RedListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [yearFilter, setYearFilter] = useState('all');

  const load = () =>
    verificationApi
      .redList()
      .then(setRows)
      .catch(() => toast.error('Failed to load red list'))
      .finally(() => setLoading(false));

  useEffect(() => {
    load();
  }, []);

  const years = useMemo(
    () => Array.from(new Set(rows.map((r) => r.academicYear.label))).sort().reverse(),
    [rows],
  );
  const q = query.trim().toLowerCase();
  // Longest-held submissions float to the top — they have waited most for the
  // faculty to re-upload and clear.
  const shown = useMemo(
    () =>
      rows
        .filter((r) => yearFilter === 'all' || r.academicYear.label === yearFilter)
        .filter((r) => !q || r.user.name.toLowerCase().includes(q) || r.user.employeeCode.toLowerCase().includes(q))
        .slice()
        .sort((a, b) => {
          const ta = a.heldAt ? new Date(a.heldAt).getTime() : Infinity;
          const tb = b.heldAt ? new Date(b.heldAt).getTime() : Infinity;
          return ta - tb;
        }),
    [rows, yearFilter, q],
  );

  const clear = async (r: RedListRow) => {
    if (!confirm(`Clear hold for ${r.user.name}? They must have re-uploaded corrected proofs.`)) return;
    setBusy(r.id);
    try {
      await verificationApi.clearHold(r.id);
      toast.success('Hold cleared');
      load();
    } catch (e: any) {
      toast.error(e.response?.data?.error ?? 'Failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="max-w-4xl">
      <PageHeader
        title="Red List"
        subtitle="Submissions held after a rejected proof — clear once the faculty re-uploads."
        help="Submissions held because a proof was rejected. They clear once the faculty re-uploads. An uncorrected proof voids that section after 14 days so review can proceed."
        breadcrumbs={[{ label: 'Red List' }]}
      />

      {loading ? (
        <div className="text-sm text-ink-muted">Loading…</div>
      ) : rows.length === 0 ? (
        <Card>
          <div className="text-sm text-ink-muted py-4 text-center">No held submissions. All clear.</div>
        </Card>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative max-w-xs flex-1 min-w-[180px]">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-subtle" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search faculty name or code"
                className="input w-full pl-9"
              />
            </div>
            <select className="input max-w-[200px]" value={yearFilter} onChange={(e) => setYearFilter(e.target.value)}>
              <option value="all">All years</option>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <span className="text-xs text-ink-muted">{shown.length} of {rows.length}</span>
          </div>
          {shown.length === 0 ? (
            <Card><div className="text-sm text-ink-muted py-4 text-center">No held submissions match the current filter.</div></Card>
          ) : (
          <div className="space-y-3">
          {shown.map((r) => (
            <Card key={r.id}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-semibold text-ink-primary flex items-center gap-2">
                    <AlertTriangle size={15} className="text-red-500" />
                    {r.user.name} <span className="text-ink-muted font-normal">{r.user.employeeCode}</span>
                  </div>
                  <div className="text-xs text-ink-muted mt-1">
                    {r.user.department?.name ?? '—'} · Submission #{r.submissionNumber} · {r.academicYear.label}
                    {r.heldAt && <> · held {new Date(r.heldAt).toLocaleString()}</>}
                  </div>
                  {r.holdReason && <div className="text-xs text-red-700 mt-1.5">{r.holdReason}</div>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => navigate(`/reviews/${r.id}`)}
                    className="inline-flex items-center gap-1 text-sm border border-surface-border px-3 py-1.5 rounded hover:bg-surface-muted"
                  >
                    <Eye size={14} /> Open
                  </button>
                  <button
                    onClick={() => clear(r)}
                    disabled={busy === r.id}
                    className="inline-flex items-center gap-1 text-sm bg-primary-600 text-white px-3 py-1.5 rounded hover:bg-primary-700 disabled:opacity-50"
                  >
                    <CheckCircle2 size={14} /> Clear hold
                  </button>
                </div>
              </div>
            </Card>
          ))}
          </div>
          )}
        </>
      )}
    </div>
  );
}
