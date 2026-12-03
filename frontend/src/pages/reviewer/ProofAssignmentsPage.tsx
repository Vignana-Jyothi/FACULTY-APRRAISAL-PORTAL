import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import {
  proofAssignmentApi, PROOF_TYPES, TYPE_LABELS,
  type AssignmentBoard, type ProofType,
} from '../../api/proofAssignments';
import PageHeader from '../../components/PageHeader';
import Card from '../../components/Card';

// A HoD hands whole proof GROUPS (Publications, Patents, Projects, Consultancy,
// Faculty Participation) to department reviewers. A group belongs to exactly one
// reviewer; unassigned groups stay with the HoD. Every other proof section is
// HoD-only and is not shown here.
export default function ProofAssignmentsPage() {
  const [board, setBoard] = useState<AssignmentBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reviewerId, setReviewerId] = useState('');
  const [downloading, setDownloading] = useState<ProofType | null>(null);

  const load = () =>
    proofAssignmentApi.getBoard()
      .then(setBoard)
      .catch(() => toast.error('Failed to load proof groups'))
      .finally(() => setLoading(false));

  useEffect(() => { load(); }, []);

  if (loading) return <div className="text-sm text-ink-muted">Loading...</div>;
  if (!board) return null;

  const unassigned = board.groups.filter((g) => !g.assignedReviewerId);
  const assigned = board.groups.filter((g) => g.assignedReviewerId);
  const selectedGroups = unassigned.filter((g) => selected.has(g.group)).map((g) => g.group);

  const toggle = (k: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k); else next.add(k);
      return next;
    });

  const assign = async () => {
    if (!reviewerId || selectedGroups.length === 0) return;
    setBusy(true);
    try {
      const r = await proofAssignmentApi.assign(reviewerId, selectedGroups);
      toast.success(`Assigned ${r.groups} group(s)`);
      setSelected(new Set());
      await load();
    } catch (e: any) {
      toast.error(e.response?.data?.error ?? 'Assign failed');
    } finally {
      setBusy(false);
    }
  };

  const reassign = async (group: string, newReviewerId: string) => {
    setBusy(true);
    try {
      await proofAssignmentApi.assign(newReviewerId, [group]);
      toast.success('Reassigned');
      await load();
    } catch (e: any) {
      toast.error(e.response?.data?.error ?? 'Reassign failed');
    } finally {
      setBusy(false);
    }
  };

  const unassign = async (group: string) => {
    setBusy(true);
    try {
      await proofAssignmentApi.unassign([group]);
      toast.success('Unassigned');
      await load();
    } catch (e: any) {
      toast.error(e.response?.data?.error ?? 'Unassign failed');
    } finally {
      setBusy(false);
    }
  };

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

  const btn = 'px-3 py-1.5 rounded border border-surface-border text-sm text-ink-secondary hover:bg-surface-muted disabled:opacity-50 disabled:cursor-not-allowed';
  const selectCls = 'border border-surface-border rounded px-3 py-2 text-sm bg-surface-base focus:outline-none focus:ring-2 focus:ring-primary-500';
  const counts = (g: { proofCount: number; facultyCount: number }) => `${g.proofCount} proof(s) · ${g.facultyCount} faculty`;

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Reviewer Assignment"
        subtitle={`${assigned.length} of ${board.groups.length} group(s) assigned · ${board.year.label}`}
        breadcrumbs={[{ label: 'Review Queue', to: '/reviews' }, { label: 'Reviewer Assignment' }]}
      />

      <Card className="mb-4">
        <p className="text-sm text-ink-secondary">
          Pick proof groups, choose a reviewer, and Assign — every faculty's proof in that group (now and later)
          goes to that reviewer. Assigned groups move to the lower list, where you can reassign them to another
          reviewer or unassign them anytime. All other proof sections are reviewed by the HoD and are not listed here.
        </p>
      </Card>

      <Card className="mb-4">
        <div className="text-xs font-medium text-ink-secondary mb-2">Unassigned groups</div>
        {unassigned.length === 0 ? (
          <div className="text-sm text-ink-muted">Every group is assigned.</div>
        ) : (
          <div className="divide-y divide-surface-border mb-3">
            {unassigned.map((g) => (
              <label key={g.group} className="flex items-center gap-3 py-2 text-sm cursor-pointer">
                <input type="checkbox" checked={selected.has(g.group)} onChange={() => toggle(g.group)} />
                <span className="flex-1">
                  <span className="text-ink-primary">{g.label}</span>
                  {g.mixed && <span className="ml-2 text-xs text-amber-600">(split — assign to unify)</span>}
                  <span className="block text-xs text-ink-muted">{g.detail}</span>
                </span>
                <span className="text-xs text-ink-muted w-48 text-right">{counts(g)}</span>
              </label>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <select value={reviewerId} onChange={(e) => setReviewerId(e.target.value)} className={`min-w-[220px] ${selectCls}`}>
            <option value="">{board.reviewers.length === 0 ? 'No reviewers in your department' : 'Select reviewer…'}</option>
            {board.reviewers.map((r) => (
              <option key={r.id} value={r.id}>{r.name} ({r.employeeCode})</option>
            ))}
          </select>
          <button
            type="button"
            onClick={assign}
            disabled={busy || !reviewerId || selectedGroups.length === 0}
            className="px-3 py-2 rounded bg-primary-600 text-white text-sm hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Assign selected groups
          </button>
          <button type="button" className={btn} onClick={() => setSelected(new Set())} disabled={selectedGroups.length === 0}>
            Clear
          </button>
          <span className="text-xs text-ink-muted">{selectedGroups.length} selected</span>
        </div>
      </Card>

      <Card className="mb-4">
        <div className="text-xs font-medium text-ink-secondary mb-2">Assigned groups</div>
        {assigned.length === 0 ? (
          <div className="text-sm text-ink-muted">No groups assigned yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-muted border-b border-surface-border">
                  <th className="py-2 pr-3">Group</th>
                  <th className="py-2 pr-3">Proofs</th>
                  <th className="py-2 pr-3">Reviewer</th>
                  <th className="py-2"></th>
                </tr>
              </thead>
              <tbody>
                {assigned.map((g) => (
                  <tr key={g.group} className="border-b border-surface-border last:border-0">
                    <td className="py-2 pr-3">
                      <span className="text-ink-primary">{g.label}</span>
                      <span className="block text-xs text-ink-muted">{g.detail}</span>
                    </td>
                    <td className="py-2 pr-3 text-xs text-ink-muted">{counts(g)}</td>
                    <td className="py-2 pr-3">
                      <select
                        value={g.assignedReviewerId!}
                        disabled={busy}
                        onChange={(e) => { if (e.target.value !== g.assignedReviewerId) reassign(g.group, e.target.value); }}
                        className={selectCls}
                      >
                        {!board.reviewers.some((r) => r.id === g.assignedReviewerId) && (
                          <option value={g.assignedReviewerId!}>{g.assignedReviewerName ?? 'Unknown reviewer'}</option>
                        )}
                        {board.reviewers.map((r) => (
                          <option key={r.id} value={r.id}>{r.name} ({r.employeeCode})</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 text-right">
                      <button type="button" className={btn} disabled={busy} onClick={() => unassign(g.group)}>
                        Unassign
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="text-xs font-medium text-ink-secondary mb-2">Offline backup</div>
        <div className="flex flex-wrap gap-2">
          {PROOF_TYPES.map((t) => (
            <button key={t} type="button" className={btn} disabled={downloading !== null} onClick={() => backup(t)}>
              Download {TYPE_LABELS[t]} backup
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}
