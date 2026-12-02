import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import {
  proofAssignmentApi, PROOF_TYPES, TYPE_LABELS,
  type AssignmentBoard, type ProofType, type ProofRef,
} from '../../api/proofAssignments';
import PageHeader from '../../components/PageHeader';
import Card from '../../components/Card';

const keyOf = (p: ProofRef) => `${p.submissionId}::${p.url}`;

const STATUS_CLS: Record<string, string> = {
  VERIFIED: 'text-emerald-700',
  REJECTED: 'text-red-600',
  PENDING: 'text-ink-muted',
};

// A HoD hands individual proofs to department reviewers. One proof belongs to
// exactly one reviewer; unassigned proofs stay with the HoD.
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
      .catch(() => toast.error('Failed to load proofs'))
      .finally(() => setLoading(false));

  useEffect(() => { load(); }, []);

  if (loading) return <div className="text-sm text-ink-muted">Loading...</div>;
  if (!board) return null;

  const proofs = board.proofs;
  const selectedRefs: ProofRef[] = proofs
    .filter((p) => selected.has(keyOf(p)))
    .map((p) => ({ submissionId: p.submissionId, url: p.url }));

  const toggle = (k: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k); else next.add(k);
      return next;
    });

  const selectType = (t: ProofType) =>
    setSelected((prev) => {
      const next = new Set(prev);
      proofs.filter((p) => p.type === t).forEach((p) => next.add(keyOf(p)));
      return next;
    });

  const assign = async () => {
    if (!reviewerId || selectedRefs.length === 0) return;
    setBusy(true);
    try {
      const r = await proofAssignmentApi.assign(reviewerId, selectedRefs);
      toast.success(`Assigned ${r.assigned} proof(s)`);
      setSelected(new Set());
      await load();
    } catch (e: any) {
      toast.error(e.response?.data?.error ?? 'Assign failed');
    } finally {
      setBusy(false);
    }
  };

  const unassign = async () => {
    if (selectedRefs.length === 0) return;
    setBusy(true);
    try {
      const r = await proofAssignmentApi.unassign(selectedRefs);
      toast.success(`Unassigned ${r.unassigned} proof(s)`);
      setSelected(new Set());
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

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Assign Proofs"
        subtitle={`${proofs.length} proof(s) · ${board.year.label}`}
        breadcrumbs={[{ label: 'Review Queue', to: '/reviews' }, { label: 'Assign Proofs' }]}
      />

      <Card className="mb-4">
        <p className="text-sm text-ink-secondary">
          Tick individual proofs, or use a "Select all" button to pick every proof of one type, then choose a
          reviewer and press Assign. Each proof goes to exactly one reviewer. Proofs you leave unassigned are
          reviewed by you.
        </p>
      </Card>

      {board.splitTypes.length > 0 && (
        <div className="border border-amber-300 bg-amber-50 text-amber-800 rounded-lg p-3 mb-4 text-sm space-y-1">
          {board.splitTypes.map((s) => (
            <div key={s.type}>
              {TYPE_LABELS[s.type]} is assigned across {s.reviewers.length} reviewers (
              {s.reviewers.map((r) => r.name).join(', ')}). Assign a whole type to one reviewer to avoid split work.
            </div>
          ))}
        </div>
      )}

      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          {PROOF_TYPES.map((t) => (
            <button key={t} type="button" className={btn} onClick={() => selectType(t)}>
              Select all {TYPE_LABELS[t]}
            </button>
          ))}
          <button type="button" className={btn} onClick={() => setSelected(new Set())} disabled={selected.size === 0}>
            Clear
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={reviewerId}
            onChange={(e) => setReviewerId(e.target.value)}
            className="min-w-[220px] border border-surface-border rounded px-3 py-2 text-sm bg-surface-base focus:outline-none focus:ring-2 focus:ring-primary-500"
          >
            <option value="">{board.reviewers.length === 0 ? 'No reviewers in your department' : 'Select reviewer…'}</option>
            {board.reviewers.map((r) => (
              <option key={r.id} value={r.id}>{r.name} ({r.employeeCode})</option>
            ))}
          </select>
          <button
            type="button"
            onClick={assign}
            disabled={busy || !reviewerId || selectedRefs.length === 0}
            className="px-3 py-2 rounded bg-primary-600 text-white text-sm hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Assign selected
          </button>
          <button type="button" onClick={unassign} disabled={busy || selectedRefs.length === 0} className={btn}>
            Unassign selected
          </button>
          <span className="text-xs text-ink-muted">{selectedRefs.length} selected</span>
        </div>
      </Card>

      <Card className="mb-4">
        {proofs.length === 0 ? (
          <div className="text-sm text-ink-muted">No proofs to assign yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-muted border-b border-surface-border">
                  <th className="py-2 pr-2 w-8"></th>
                  <th className="py-2 pr-3">Faculty</th>
                  <th className="py-2 pr-3">Section</th>
                  <th className="py-2 pr-3">Item</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Assigned to</th>
                </tr>
              </thead>
              <tbody>
                {proofs.map((p) => {
                  const k = keyOf(p);
                  return (
                    <tr key={k} className="border-b border-surface-border last:border-0">
                      <td className="py-2 pr-2">
                        <input type="checkbox" checked={selected.has(k)} onChange={() => toggle(k)} />
                      </td>
                      <td className="py-2 pr-3">
                        <div className="text-ink-primary">{p.faculty.name}</div>
                        <div className="text-xs text-ink-muted">{p.faculty.employeeCode}</div>
                      </td>
                      <td className="py-2 pr-3 text-ink-secondary">{p.section}</td>
                      <td className="py-2 pr-3 text-ink-secondary">{p.item}</td>
                      <td className="py-2 pr-3 text-ink-secondary">{p.type ? TYPE_LABELS[p.type] : '—'}</td>
                      <td className={`py-2 pr-3 ${STATUS_CLS[p.status] ?? 'text-ink-muted'}`}>{p.status}</td>
                      <td className="py-2 text-ink-secondary">{p.assignedReviewerName ?? '—'}</td>
                    </tr>
                  );
                })}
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
