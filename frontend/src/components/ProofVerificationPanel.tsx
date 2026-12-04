import { useEffect, useState, useCallback } from 'react';
import toast from 'react-hot-toast';
import { CheckCircle, XCircle, Eye, Download, ShieldCheck, AlertTriangle, Clock } from 'lucide-react';
import Card from './Card';
import { useAuthStore } from '../store/authStore';
import { uploadApi } from '../api/uploads';
import { verificationApi, type ProofListResponse, type ProofRow } from '../api/verification';

// Mirrors the server's PROOF_CHECK_STATUSES (verificationController): proofs
// are checked on the draft during the year and through the review, up to the
// decision (owner decision 2026-09-19).
const PROOF_CHECK_STATUSES = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'HOLD', 'FINAL_REVIEW'];

const STATUS_STYLE: Record<ProofRow['status'], string> = {
  VERIFIED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-red-50 text-red-700 border-red-200',
  NEEDS_MORE: 'bg-amber-50 text-amber-700 border-amber-200',
  PENDING: 'bg-surface-muted text-ink-muted border-surface-border',
};

const STATUS_LABEL: Record<ProofRow['status'], string> = {
  VERIFIED: 'VERIFIED', REJECTED: 'REJECTED', NEEDS_MORE: 'MORE NEEDED', PENDING: 'PENDING',
};

// Pending-first stacking: unresolved proofs float up. PENDING needs a decision,
// NEEDS_MORE is awaiting the rest of the proof, REJECTED is awaiting re-upload,
// VERIFIED is done. Sections are then ordered by their most-urgent proof, so
// sections still needing attention come first.
const PROOF_RANK: Record<ProofRow['status'], number> = { PENDING: 0, NEEDS_MORE: 1, REJECTED: 2, VERIFIED: 3 };

// Open a proof: external links (Google Drive etc.) directly; internal uploaded
// files via the authenticated route.
async function openProof(url: string) {
  if (url.includes('/uploads/')) {
    try {
      const objectUrl = await uploadApi.viewProof(url);
      window.open(objectUrl, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch {
      toast.error('Could not open file');
    }
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

// Download a proof to disk. Uploaded files go through the authenticated route;
// external links (Drive etc.) just open in a new tab to save from there.
async function downloadProof(url: string) {
  if (url.includes('/uploads/')) {
    try {
      await uploadApi.downloadProof(url);
    } catch {
      toast.error('Could not download file');
    }
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export default function ProofVerificationPanel({
  submissionId,
  onChanged,
  readOnly,
}: {
  submissionId: string;
  onChanged?: (allVerified: boolean) => void;
  readOnly?: boolean;
}) {
  const [data, setData] = useState<ProofListResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | ProofRow['status']>('all');
  const { hasRole } = useAuthStore();
  // Proof verification belongs to the department review layer — HoD or incharge
  // (REVIEWER). The maintenance admin no longer touches appraisal content.
  const canEdit = !readOnly && (hasRole('HOD') || hasRole('REVIEWER'));

  const load = useCallback(() => {
    verificationApi
      .listProofs(submissionId)
      .then((d) => {
        setData(d);
        onChanged?.(d.summary.allVerified);
      })
      .catch(() => toast.error('Failed to load proofs'));
  }, [submissionId, onChanged]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (p: ProofRow, status: 'VERIFIED' | 'REJECTED' | 'NEEDS_MORE') => {
    let comment: string | undefined;
    if (status === 'REJECTED') {
      const c = window.prompt('Reason for rejecting this proof (optional):') ?? '';
      comment = c.trim() || undefined;
    }
    if (status === 'NEEDS_MORE') {
      // The proof is acceptable but incomplete — the message is required and the
      // faculty sees it on their draft. No red-list.
      const c = window.prompt('Message to the faculty — what more is needed? (e.g. "First page only — add the acceptance letter too")') ?? '';
      if (!c.trim()) { toast.error('A message is required to ask for more.'); return; }
      comment = c.trim();
    }
    setBusy(p.url);
    try {
      await verificationApi.verifyProof(submissionId, p.url, status, comment);
      toast.success(`Proof ${status.toLowerCase()}`);
      load();
    } catch (e: any) {
      toast.error(e.response?.data?.error ?? 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  if (!data) return null;

  const { proofs, summary, submission } = data;
  const counts = {
    PENDING: proofs.filter((p) => p.status === 'PENDING').length,
    NEEDS_MORE: proofs.filter((p) => p.status === 'NEEDS_MORE').length,
    REJECTED: proofs.filter((p) => p.status === 'REJECTED').length,
    VERIFIED: proofs.filter((p) => p.status === 'VERIFIED').length,
  };
  const visible = proofs.filter((p) => statusFilter === 'all' || p.status === statusFilter);
  // Order sections by their most-urgent visible proof (first-appearance stable
  // for ties), so sections still needing attention sit at the top.
  const sectionRank = new Map<string, number>();
  const sectionOrder: string[] = [];
  for (const p of visible) {
    if (!sectionRank.has(p.section)) {
      sectionRank.set(p.section, PROOF_RANK[p.status]);
      sectionOrder.push(p.section);
    } else {
      sectionRank.set(p.section, Math.min(sectionRank.get(p.section)!, PROOF_RANK[p.status]));
    }
  }
  const sections = sectionOrder.slice().sort((a, b) => sectionRank.get(a)! - sectionRank.get(b)!);
  // Same window the server enforces (PROOF_CHECK_STATUSES): from the draft to
  // the decision. On a draft a reject only asks the faculty to replace it.
  const inReview = PROOF_CHECK_STATUSES.includes(submission.status);
  const isDraft = submission.status === 'DRAFT';
  const canAct = canEdit && inReview;

  return (
    <Card>
      <div className="flex items-center justify-between mb-3 pb-2 border-b border-accent-500/30">
        <h2 className="text-sm font-semibold text-ink-primary font-serif flex items-center gap-2">
          <ShieldCheck size={15} className="text-primary-600" /> Proof Verification
        </h2>
        <span
          className={`text-xs font-semibold px-2 py-0.5 rounded border ${
            summary.allVerified ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'
          }`}
        >
          {summary.verified}/{summary.total} verified
        </span>
      </div>

      {submission.redListed && (
        <div className="mb-3 flex items-start gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <div>
            <span className="font-semibold">On hold / red-listed.</span> {submission.holdReason}
          </div>
        </div>
      )}

      {canAct && isDraft && summary.total > 0 && (
        <p className="mb-3 text-xs text-ink-muted">
          This is a draft in progress. Verified proofs carry into the final submission. Rejecting one red-lists the
          faculty and notifies them — the draft stays editable so they can replace it, and the red list clears once
          every rejected proof is re-verified.
        </p>
      )}
      {canAct && !isDraft && !summary.allVerified && summary.total > 0 && (
        <p className="mb-3 text-xs text-amber-700">Approval is blocked until every proof is verified.</p>
      )}
      {canEdit && !inReview && summary.total > 0 && (
        <p className="mb-3 text-xs text-ink-muted">
          Proofs can be verified or rejected on the draft and until the appraisal is decided (now {submission.status}).
        </p>
      )}

      {proofs.length === 0 ? (
        <div className="text-xs text-ink-muted">No proofs attached to this submission.</div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            {([
              ['all', `All (${summary.total})`],
              ['PENDING', `Pending (${counts.PENDING})`],
              ['NEEDS_MORE', `More needed (${counts.NEEDS_MORE})`],
              ['REJECTED', `Rejected (${counts.REJECTED})`],
              ['VERIFIED', `Verified (${counts.VERIFIED})`],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setStatusFilter(val)}
                className={`text-xs px-2 py-1 rounded border ${
                  statusFilter === val
                    ? 'bg-primary-600 text-white border-primary-600'
                    : 'border-surface-border text-ink-secondary hover:bg-surface-muted'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {visible.length === 0 ? (
            <div className="text-xs text-ink-muted">No proofs match this filter.</div>
          ) : (
          <div className="space-y-4">
          {sections.map((section) => (
            <div key={section}>
              <div className="text-xs font-semibold uppercase tracking-wider text-ink-muted mb-1.5">{section}</div>
              <div className="space-y-1.5">
                {visible
                  .filter((p) => p.section === section)
                  .slice()
                  .sort((a, b) => PROOF_RANK[a.status] - PROOF_RANK[b.status] || a.item.localeCompare(b.item))
                  .map((p) => (
                    <div key={p.id} className="flex items-center gap-2 rounded border border-surface-border px-3 py-2 text-xs flex-wrap">
                      <span className="font-medium text-ink-primary truncate max-w-[180px]" title={p.item}>
                        {p.item}
                      </span>
                      <span className="text-ink-muted">· {p.field}</span>
                      <button onClick={() => openProof(p.url)} className="inline-flex items-center gap-1 text-primary-600 hover:underline">
                        <Eye size={12} /> View
                      </button>
                      <button onClick={() => downloadProof(p.url)} className="inline-flex items-center gap-1 text-primary-600 hover:underline">
                        <Download size={12} /> Download
                      </button>
                      <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${STATUS_STYLE[p.status]}`}>
                        {p.status === 'VERIFIED' ? <CheckCircle size={11} /> : p.status === 'REJECTED' ? <XCircle size={11} /> : p.status === 'NEEDS_MORE' ? <AlertTriangle size={11} /> : <Clock size={11} />}
                        {STATUS_LABEL[p.status]}
                      </span>
                      {(p.status === 'REJECTED' || p.status === 'NEEDS_MORE') && p.comment && (
                        <span className={`${p.status === 'NEEDS_MORE' ? 'text-amber-700' : 'text-red-700'} truncate max-w-[200px]`} title={p.comment}>“{p.comment}”</span>
                      )}
                      <div className="flex-1" />
                      {canAct && (
                        <>
                          <button
                            onClick={() => act(p, 'VERIFIED')}
                            disabled={busy === p.url || p.status === 'VERIFIED'}
                            className="inline-flex items-center gap-1 rounded border border-emerald-300 text-emerald-700 px-2 py-1 hover:bg-emerald-50 disabled:opacity-40"
                          >
                            <CheckCircle size={12} /> Verify
                          </button>
                          <button
                            onClick={() => act(p, 'NEEDS_MORE')}
                            disabled={busy === p.url || p.status === 'NEEDS_MORE'}
                            title="The proof is fine but incomplete — ask the faculty to add the rest. No red-list."
                            className="inline-flex items-center gap-1 rounded border border-amber-300 text-amber-700 px-2 py-1 hover:bg-amber-50 disabled:opacity-40"
                          >
                            <AlertTriangle size={12} /> Needs more
                          </button>
                          <button
                            onClick={() => act(p, 'REJECTED')}
                            disabled={busy === p.url || p.status === 'REJECTED'}
                            className="inline-flex items-center gap-1 rounded border border-red-300 text-red-700 px-2 py-1 hover:bg-red-50 disabled:opacity-40"
                          >
                            <XCircle size={12} /> Reject
                          </button>
                        </>
                      )}
                    </div>
                  ))}
              </div>
            </div>
          ))}
          </div>
          )}
        </>
      )}
    </Card>
  );
}
