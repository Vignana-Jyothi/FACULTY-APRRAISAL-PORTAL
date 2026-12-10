import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ShieldCheck } from 'lucide-react';
import {
  proofAssignmentApi, PROOF_TYPES, TYPE_LABELS,
  type AssignmentBoard, type ProofType,
} from '../../api/proofAssignments';
import { deptReviewerApi, type DeptRosterMember } from '../../api/deptReviewers';
import PageHeader from '../../components/PageHeader';
import Card from '../../components/Card';
import SearchableSelect, { type SearchableOption } from '../../components/SearchableSelect';

// Merged reviewer workspace: the HoD both appoints department reviewers and
// hands them proof GROUPS, in one place. Flow is reviewer-first — pick a member
// (an existing reviewer, or any faculty, who is granted the reviewer role on the
// spot), then the side dropdown offers the groups that reviewer does not yet
// hold, and Assign gives them every faculty's proof in those groups (now and
// later). A group may be held by several reviewers (shared workload). Every
// other proof section is HoD-only and is not shown here.
export default function ProofAssignmentsPage() {
  const [board, setBoard] = useState<AssignmentBoard | null>(null);
  const [roster, setRoster] = useState<DeptRosterMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [memberId, setMemberId] = useState('');
  const [downloading, setDownloading] = useState<ProofType | null>(null);

  const load = () =>
    Promise.all([proofAssignmentApi.getBoard(), deptReviewerApi.list()])
      .then(([b, r]) => { setBoard(b); setRoster(r); })
      .catch(() => toast.error('Failed to load reviewers'))
      .finally(() => setLoading(false));

  useEffect(() => { load(); }, []);

  if (loading) return <div className="text-sm text-ink-muted">Loading...</div>;
  if (!board) return null;

  const assigned = board.groups.filter((g) => g.reviewers.length > 0);
  const reviewers = roster.filter((m) => m.isReviewer);
  const candidates = roster.filter((m) => !m.isReviewer);
  const selectedGroups = [...selected];

  const chosen = roster.find((m) => m.id === memberId) ?? null;
  const isNewReviewer = !!chosen && !chosen.isReviewer;
  // Reviewer picker options (searchable): existing reviewers first, then any
  // faculty who would be granted the role on assign.
  const reviewerOptions: SearchableOption[] = [
    ...reviewers.map((m) => ({ value: m.id, label: `${m.name} (${m.employeeCode})`, group: 'Current reviewers' })),
    ...candidates.map((m) => ({
      value: m.id,
      label: `${m.name} (${m.employeeCode})`,
      hint: m.designation ? `— ${m.designation}` : undefined,
      group: 'Add a new reviewer (grants the role)',
    })),
  ];
  // Groups the chosen member does not already hold (a brand-new reviewer holds
  // none, so all five are offered), minus those already picked.
  const assignable = memberId
    ? board.groups.filter((g) => !g.reviewers.some((r) => r.id === memberId) && !selected.has(g.group))
    : [];
  const groupLabel = (key: string) => board.groups.find((g) => g.group === key)?.label ?? key;

  const pickMember = (id: string) => { setMemberId(id); setSelected(new Set()); };
  const addGroup = (k: string) => { if (k) setSelected((prev) => new Set(prev).add(k)); };
  const removeGroup = (k: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(k);
      return next;
    });

  const assign = async () => {
    if (!memberId || selectedGroups.length === 0) return;
    setBusy(true);
    try {
      // New faculty: grant the reviewer role first (same request path the
      // backend checks), then hand over the groups.
      if (isNewReviewer) await deptReviewerApi.add(memberId);
      const r = await proofAssignmentApi.assign(memberId, selectedGroups);
      toast.success(isNewReviewer ? `Reviewer added and ${r.groups} group(s) assigned` : `Assigned ${r.groups} group(s)`);
      setSelected(new Set());
      setMemberId('');
      await load();
    } catch (e: any) {
      toast.error(e.response?.data?.error ?? 'Assign failed');
    } finally {
      setBusy(false);
    }
  };

  // Add another reviewer to a group that already has one (shared workload).
  const addReviewer = async (group: string, newReviewerId: string) => {
    if (!newReviewerId) return;
    setBusy(true);
    try {
      await proofAssignmentApi.assign(newReviewerId, [group]);
      toast.success('Reviewer added');
      await load();
    } catch (e: any) {
      toast.error(e.response?.data?.error ?? 'Add failed');
    } finally {
      setBusy(false);
    }
  };

  // Remove one reviewer from a group (the others stay).
  const removeReviewer = async (group: string, reviewerId: string) => {
    setBusy(true);
    try {
      await proofAssignmentApi.unassign([group], reviewerId);
      toast.success('Reviewer removed');
      await load();
    } catch (e: any) {
      toast.error(e.response?.data?.error ?? 'Remove failed');
    } finally {
      setBusy(false);
    }
  };

  // Clear the whole group (every reviewer) back to the HoD-only pool.
  const unassignAll = async (group: string) => {
    setBusy(true);
    try {
      await proofAssignmentApi.unassign([group]);
      toast.success('Group cleared');
      await load();
    } catch (e: any) {
      toast.error(e.response?.data?.error ?? 'Unassign failed');
    } finally {
      setBusy(false);
    }
  };

  // Stand a reviewer down entirely (revoke the role). Their group assignments
  // are released too, so the groups fall back to the HoD.
  const standDown = async (m: DeptRosterMember) => {
    setRemoving(m.id);
    try {
      const held = board.groups.filter((g) => g.reviewers.some((r) => r.id === m.id)).map((g) => g.group);
      for (const group of held) await proofAssignmentApi.unassign([group], m.id);
      await deptReviewerApi.remove(m.id);
      toast.success(`${m.name} is no longer a reviewer`);
      await load();
    } catch (e: any) {
      toast.error(e.response?.data?.error ?? 'Change failed');
    } finally {
      setRemoving(null);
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
        title="Reviewers & Assignment"
        subtitle={`${reviewers.length} reviewer(s) · ${assigned.length} of ${board.groups.length} group(s) assigned · ${board.year.label}`}
        breadcrumbs={[{ label: 'Review Queue', to: '/reviews' }, { label: 'Reviewers & Assignment' }]}
      />

      <Card className="mb-4">
        <p className="text-sm text-ink-secondary">
          Choose a reviewer — or any faculty, who becomes a reviewer automatically — then pick the proof groups they
          should get and Assign. Every faculty's proof in that group (now and later) goes to them. A group can have
          several reviewers to share a heavy workload. All other proof sections are reviewed by the HoD.
        </p>
      </Card>

      {/* Reviewer-first assign: pick member, then the side dropdown of groups. */}
      <Card className="mb-4">
        <div className="text-xs font-medium text-ink-secondary mb-2">Assign work to a reviewer</div>
        <div className="flex flex-wrap items-start gap-2">
          <div>
            <label className="block text-[11px] text-ink-muted mb-1">Reviewer</label>
            <SearchableSelect
              value={memberId}
              onChange={pickMember}
              options={reviewerOptions}
              placeholder="Select a reviewer…"
              emptyText="No faculty match"
              aria-label="Select a reviewer"
              className="min-w-[240px]"
            />
          </div>

          <div>
            <label className="block text-[11px] text-ink-muted mb-1">Proof groups to assign</label>
            <select
              value=""
              disabled={!memberId || assignable.length === 0}
              onChange={(e) => addGroup(e.target.value)}
              className={`min-w-[240px] ${selectCls} disabled:bg-surface-muted disabled:text-ink-muted`}
            >
              <option value="">
                {!memberId ? 'Choose a reviewer first…' : assignable.length === 0 ? 'Holds every group already' : 'Add a group…'}
              </option>
              {assignable.map((g) => (
                <option key={g.group} value={g.group}>{g.label} — {counts(g)}</option>
              ))}
            </select>
          </div>

          <div className="pt-[22px]">
            <button
              type="button"
              onClick={assign}
              disabled={busy || !memberId || selectedGroups.length === 0}
              className="px-3 py-2 rounded bg-primary-600 text-white text-sm hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isNewReviewer ? 'Add reviewer & assign' : 'Assign'}
            </button>
          </div>
        </div>

        {/* Picked groups as removable chips. */}
        {selectedGroups.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-ink-muted">Assigning:</span>
            {selectedGroups.map((k) => (
              <span key={k} className="inline-flex items-center gap-1 rounded-full bg-primary-50 text-primary-700 px-2 py-0.5 text-xs">
                {groupLabel(k)}
                <button type="button" aria-label={`Remove ${groupLabel(k)}`} className="hover:text-red-600" onClick={() => removeGroup(k)}>×</button>
              </span>
            ))}
          </div>
        )}
      </Card>

      {/* Assigned groups. */}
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
                  <th className="py-2 pr-3">Reviewers</th>
                  <th className="py-2"></th>
                </tr>
              </thead>
              <tbody>
                {assigned.map((g) => {
                  const addable = reviewers.filter((r) => !g.reviewers.some((x) => x.id === r.id));
                  return (
                    <tr key={g.group} className="border-b border-surface-border last:border-0 align-top">
                      <td className="py-2 pr-3">
                        <span className="text-ink-primary">{g.label}</span>
                        <span className="block text-xs text-ink-muted">{g.detail}</span>
                        {g.partial && <span className="block text-xs text-amber-600">(a reviewer holds only part of this group)</span>}
                      </td>
                      <td className="py-2 pr-3 text-xs text-ink-muted">{counts(g)}</td>
                      <td className="py-2 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {g.reviewers.map((r) => (
                            <span key={r.id} className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 text-xs text-ink-primary">
                              {r.name}
                              <button
                                type="button"
                                aria-label={`Remove ${r.name}`}
                                title={`Remove ${r.name}`}
                                className="text-ink-muted hover:text-red-600 disabled:opacity-50"
                                disabled={busy}
                                onClick={() => removeReviewer(g.group, r.id)}
                              >
                                ×
                              </button>
                            </span>
                          ))}
                          {addable.length > 0 && (
                            <SearchableSelect
                              value=""
                              disabled={busy}
                              onChange={(id) => addReviewer(g.group, id)}
                              options={addable.map((r) => ({ value: r.id, label: `${r.name} (${r.employeeCode})` }))}
                              placeholder="+ Add reviewer…"
                              emptyText="No reviewers to add"
                              aria-label="Add a reviewer to this group"
                              className="min-w-[200px]"
                            />
                          )}
                        </div>
                      </td>
                      <td className="py-2 text-right">
                        <button type="button" className={btn} disabled={busy} onClick={() => unassignAll(g.group)}>
                          Clear group
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Department reviewers roster (merged from the old Reviewers tab). */}
      <Card className="mb-4">
        <div className="text-xs font-medium text-ink-secondary mb-2">Department reviewers</div>
        {reviewers.length === 0 ? (
          <div className="text-sm text-ink-muted">No reviewers yet. Assign work to a faculty above to appoint one.</div>
        ) : (
          <div className="divide-y divide-surface-border">
            {reviewers.map((m) => {
              const groups = board.groups.filter((g) => g.reviewers.some((r) => r.id === m.id));
              return (
                <div key={m.id} className="flex items-center gap-3 py-2 text-sm">
                  <ShieldCheck size={14} className="text-emerald-600 shrink-0" />
                  <span className="flex-1">
                    <span className="text-ink-primary font-medium">{m.name}</span>
                    <span className="text-ink-muted"> ({m.employeeCode}){m.designation ? ` — ${m.designation}` : ''}</span>
                    <span className="block text-xs text-ink-muted">
                      {groups.length === 0 ? 'No groups assigned' : `Holds: ${groups.map((g) => g.label).join(', ')}`}
                    </span>
                  </span>
                  <button type="button" className={btn} disabled={removing === m.id} onClick={() => standDown(m)}>
                    {removing === m.id ? 'Removing…' : 'Remove reviewer'}
                  </button>
                </div>
              );
            })}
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
