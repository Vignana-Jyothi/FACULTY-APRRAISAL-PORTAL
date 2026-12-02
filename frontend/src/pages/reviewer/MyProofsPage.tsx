import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  proofAssignmentApi, PROOF_TYPES, TYPE_LABELS,
  type MineResponse, type ProofType,
} from '../../api/proofAssignments';
import PageHeader from '../../components/PageHeader';
import Card from '../../components/Card';

const STATUS_CLS: Record<string, string> = {
  VERIFIED: 'text-emerald-700',
  REJECTED: 'text-red-600',
  PENDING: 'text-ink-muted',
};

// A reviewer sees only the proofs their HoD assigned to them.
export default function MyProofsPage() {
  const [data, setData] = useState<MineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<ProofType | null>(null);

  useEffect(() => {
    proofAssignmentApi.mine()
      .then(setData)
      .catch(() => toast.error('Failed to load your proofs'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="text-sm text-ink-muted">Loading...</div>;

  const proofs = data?.proofs ?? [];
  const types = PROOF_TYPES.filter((t) => proofs.some((p) => p.type === t));

  const backup = async (t: ProofType) => {
    setDownloading(t);
    try {
      const blob = await proofAssignmentApi.backup(t);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${t}-backup.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Backup download failed');
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Proofs to Review"
        subtitle={data ? `${proofs.length} proof(s) · ${data.year.label}` : undefined}
      />

      {proofs.length === 0 ? (
        <Card>
          <div className="text-sm text-ink-muted">
            No proofs assigned to you yet. Your HoD assigns proofs for you to review.
          </div>
        </Card>
      ) : (
        <>
          {types.length > 0 && (
            <Card className="mb-4">
              <div className="text-xs font-medium text-ink-secondary mb-2">Offline backup</div>
              <div className="flex flex-wrap gap-2">
                {types.map((t) => (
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
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-ink-muted border-b border-surface-border">
                    <th className="py-2 pr-3">Faculty</th>
                    <th className="py-2 pr-3">Section</th>
                    <th className="py-2 pr-3">Item</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {proofs.map((p) => (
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
