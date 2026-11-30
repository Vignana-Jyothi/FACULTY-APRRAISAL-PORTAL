import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { reviewApi } from '../../api/appraisals';
import toast from 'react-hot-toast';
import { FileText, Search } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import Card from '../../components/Card';
import StatusBadge from '../../components/StatusBadge';

// Pending-first stacking: freshly submitted appraisals (nothing done yet) float
// to the top, then in-progress reviews, then holds. Within a rank the
// longest-waiting submission comes first.
const STATUS_RANK: Record<string, number> = {
  SUBMITTED: 0,
  UNDER_REVIEW: 1,
  FINAL_REVIEW: 2,
  HOLD: 3,
};
const rankOf = (s: string) => (s in STATUS_RANK ? STATUS_RANK[s] : 9);

export default function ReviewQueuePage() {
  const [pending, setPending] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  useEffect(() => {
    reviewApi.listPending()
      .then(setPending)
      .catch(() => toast.error('Failed to load'))
      .finally(() => setLoading(false));
  }, []);

  // Distinct statuses actually present, in rank order, for the filter dropdown.
  const statuses = useMemo(
    () => Array.from(new Set(pending.map((s) => s.status as string))).sort((a, b) => rankOf(a) - rankOf(b)),
    [pending],
  );

  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      pending
        .filter((s) => statusFilter === 'all' || s.status === statusFilter)
        .filter(
          (s) =>
            !q ||
            s.user?.name?.toLowerCase().includes(q) ||
            s.user?.employeeCode?.toLowerCase().includes(q),
        )
        .slice()
        .sort((a, b) => {
          const r = rankOf(a.status) - rankOf(b.status);
          if (r !== 0) return r;
          const ta = a.submittedAt ? new Date(a.submittedAt).getTime() : Infinity;
          const tb = b.submittedAt ? new Date(b.submittedAt).getTime() : Infinity;
          return ta - tb;
        }),
    [pending, statusFilter, q],
  );

  if (loading) return <div className="text-sm text-ink-muted">Loading...</div>;

  return (
    <div className="max-w-4xl">
      <PageHeader
        title="Review Queue"
        help="Appraisals waiting for your review. Open one to score categories 1–5, verify proofs and record category 6."
        subtitle={`${pending.length} submission(s) awaiting review`}
        breadcrumbs={[{ label: 'Home' }, { label: 'Review Queue' }]}
        actions={
          <Link to="/drafts" className="text-sm border border-surface-border px-3 py-1.5 rounded hover:bg-surface-muted">
            Drafts in progress →
          </Link>
        }
      />

      {pending.length === 0 ? (
        <Card className="text-center py-8">
          <FileText className="mx-auto text-ink-subtle mb-3" size={40} />
          <p className="text-ink-muted text-sm">No pending reviews.</p>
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
            <select className="input max-w-[200px]" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All statuses</option>
              {statuses.map((s) => (
                <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
              ))}
            </select>
            <span className="text-xs text-ink-muted">{shown.length} of {pending.length}</span>
          </div>
          {shown.length === 0 ? (
            <Card className="text-center py-6"><p className="text-ink-muted text-sm">No submissions match the current filter.</p></Card>
          ) : (
          <Card padding="none">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-primary-700 text-white text-xs">
                <th className="text-left px-5 py-2.5 font-medium">Faculty</th>
                <th className="text-left px-5 py-2.5 font-medium">Department</th>
                <th className="text-left px-5 py-2.5 font-medium">Submission</th>
                <th className="text-left px-5 py-2.5 font-medium">Submitted</th>
                <th className="text-left px-5 py-2.5 font-medium">Status</th>
                <th className="px-5 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-border">
              {shown.map((sub, i) => (
                <tr key={sub.id} className={i % 2 === 1 ? 'bg-surface-muted/50' : ''}>
                  <td className="px-5 py-3 font-medium text-ink-primary">
                    {sub.user.name} <span className="text-ink-muted font-normal">({sub.user.employeeCode})</span>
                  </td>
                  <td className="px-5 py-3 text-ink-secondary">{sub.user.department?.name ?? '—'}</td>
                  <td className="px-5 py-3 text-ink-secondary">#{sub.submissionNumber} — {sub.academicYear?.label}</td>
                  <td className="px-5 py-3 text-ink-muted">{sub.submittedAt ? new Date(sub.submittedAt).toLocaleDateString() : '—'}</td>
                  <td className="px-5 py-3"><StatusBadge status={sub.status} /></td>
                  <td className="px-5 py-3">
                    <Link
                      to={`/reviews/${sub.id}`}
                      className="text-sm bg-primary-600 text-white px-3 py-1 rounded hover:bg-primary-700 inline-block"
                    >
                      Review
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </Card>
          )}
        </>
      )}
    </div>
  );
}
