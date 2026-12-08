import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Upload, FileText, X, Eye, Loader2, Link as LinkIcon, AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import { uploadApi } from '../api/uploads';

interface Props {
  value: string | null | undefined;          // current file URL
  onChange: (url: string | null) => void;
  readOnly?: boolean;
  accept?: string;
  label?: string;
}

const DEFAULT_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp';

type UploadError = { title: string; detail: string; hint?: string };

function isExternal(url: string): boolean {
  return /^https?:\/\//i.test(url) && !url.includes('/uploads/');
}

function fileName(url: string): string {
  if (isExternal(url)) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'link'; }
  }
  // strip uuid prefix "<uuid>-name.ext" → "name.ext"
  const base = url.split('/').pop() ?? url;
  const dash = base.indexOf('-', 36); // uuid is 36 chars
  return dash > 0 ? base.slice(dash + 1) : base;
}

export default function FileUpload({ value, onChange, readOnly, accept = DEFAULT_ACCEPT, label }: Props) {
  const [uploading, setUploading] = useState(false);
  const [pct, setPct] = useState(0);
  const [linkMode, setLinkMode] = useState(false);
  const [link, setLink] = useState('');
  const [maxMb, setMaxMb] = useState<number | null>(null);
  const [err, setErr] = useState<UploadError | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { uploadApi.limits().then((l) => setMaxMb(l.maxMb)).catch(() => {}); }, []);

  // Human-readable accepted formats from the accept list (".pdf,.jpg" -> "PDF, JPG").
  const formats = [...new Set(accept.split(',').map((s) => s.trim().replace(/^\./, '').toUpperCase()).filter(Boolean))].join(', ');
  const formatHint = `Allowed: ${formats}${maxMb ? ` · up to ${maxMb} MB` : ''}. For a bigger or different file, use “Link” to paste a share link (Google Drive…) instead.`;

  const saveLink = () => {
    const url = link.trim();
    if (!/^https?:\/\//i.test(url)) {
      setErr({ title: 'That link does not look right', detail: 'A link must start with http:// or https://', hint: 'Paste the full share URL (e.g. a Google Drive link).' });
      return;
    }
    setErr(null);
    onChange(url);
    setLink('');
    setLinkMode(false);
    toast.success('Link saved');
  };

  const onPick = async (file: File) => {
    setErr(null);
    // Check the size before uploading. The server enforces this too, but there
    // is no reason to push 40 MB up the wire only to be refused at the far end.
    // Links are exempt — they never pass through the upload path at all.
    try {
      const { maxBytes, maxMb } = await uploadApi.limits();
      if (file.size > maxBytes) {
        setErr({
          title: 'This file is too large to upload',
          detail: `“${file.name}” is ${(file.size / 1024 / 1024).toFixed(1)} MB — the limit is ${maxMb} MB.`,
          hint: 'Compress or split the file, or use “Link” to point at it instead.',
        });
        if (inputRef.current) inputRef.current.value = '';
        return;
      }
    } catch {
      // Limits unavailable — let the server be the judge rather than blocking.
    }

    setUploading(true);
    setPct(0);
    try {
      const res = await uploadApi.uploadProof(file, setPct);
      onChange(res.url);
      toast.success('Proof uploaded');
    } catch (e: any) {
      const server = e?.response?.data?.error as string | undefined;
      setErr({
        title: 'Proof could not be uploaded',
        detail: server ?? 'The upload did not go through. The file may be the wrong type, too large, or the connection dropped.',
        hint: formatHint,
      });
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const remove = async () => {
    const url = value;
    setErr(null);
    onChange(null);
    // Best-effort. The server keeps (409) a file a saved appraisal or event
    // still points at, since this runs before the form is saved and the person
    // may leave without saving; only an unsaved upload is actually deleted.
    if (url) uploadApi.deleteProof(url).catch(() => {});
  };

  // Open the proof — external links directly, internal files via the
  // authenticated route (not a direct URL).
  const openProof = async () => {
    if (!value) return;
    setErr(null);
    if (isExternal(value)) {
      window.open(value, '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      await uploadApi.openInNewTab(value);
    } catch (e: any) {
      const status = e?.response?.status;
      setErr(
        status === 403
          ? { title: 'You can’t open this proof', detail: 'This file belongs to another faculty member and you are not authorised to view it.', hint: 'Only the uploader, their department HoD/reviewer and the principal can open it.' }
          : status === 404
            ? { title: 'This proof is missing', detail: 'The file is no longer on the server, though the appraisal still points at it.', hint: 'Remove it and upload the proof again, or paste a link to it.' }
            : { title: 'Could not open this proof', detail: 'The server did not return the file. This is usually a temporary problem.', hint: 'Try again in a moment; if it keeps failing, re-upload the proof.' }
      );
    }
  };

  // A prominent, dismissable card that explains exactly why an upload or a view
  // failed — deliberately not a toast, so the reason stays on screen.
  const errorCard = err ? (
    <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-50 p-3 text-red-800">
      <AlertTriangle size={18} className="mt-0.5 shrink-0 text-red-500" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-snug">{err.title}</p>
        <p className="mt-0.5 text-xs leading-snug">{err.detail}</p>
        {err.hint && <p className="mt-1 text-[11px] leading-snug text-red-700">{err.hint}</p>}
      </div>
      <button type="button" onClick={() => setErr(null)} className="shrink-0 text-red-500 hover:text-red-700" title="Dismiss">
        <X size={14} />
      </button>
    </div>
  ) : null;

  // Read-only: just a view link (or dash) — but a failed view still gets the card.
  if (readOnly) {
    return (
      <div className="space-y-2">
        {errorCard}
        {!value ? (
          <span className="text-xs text-ink-subtle">—</span>
        ) : (
          <button type="button" onClick={openProof}
            className="inline-flex items-center gap-1 text-xs text-primary-600 hover:underline">
            <Eye size={11} /> View proof
          </button>
        )}
      </div>
    );
  }

  // Interactive body — one of: uploaded / uploading / link-paste / empty.
  let body: ReactNode;
  if (value && !uploading) {
    body = (
      <div className="flex items-center gap-2 text-xs">
        <FileText size={13} className="text-primary-600 shrink-0" />
        <button type="button" onClick={openProof}
          className="text-primary-600 hover:underline truncate max-w-[140px] text-left" title={fileName(value)}>
          {fileName(value)}
        </button>
        <button type="button" onClick={remove} className="text-danger-500 hover:text-red-700 shrink-0" title="Remove">
          <X size={13} />
        </button>
      </div>
    );
  } else if (uploading) {
    body = (
      <div className="flex items-center gap-2 text-xs text-ink-muted">
        <Loader2 size={13} className="animate-spin" /> Uploading {pct}%
      </div>
    );
  } else if (linkMode) {
    body = (
      <div className="flex items-center gap-1.5">
        <input
          autoFocus
          type="url"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveLink(); } }}
          placeholder="Paste link (Google Drive…)"
          className="text-xs border border-surface-border rounded px-2 py-1 w-48 focus:outline-none focus:ring-2 focus:ring-primary-500"
        />
        <button type="button" onClick={saveLink} className="text-xs text-primary-600 hover:underline">Save</button>
        <button type="button" onClick={() => { setLinkMode(false); setLink(''); }} className="text-xs text-ink-muted hover:underline">Cancel</button>
      </div>
    );
  } else {
    body = (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 text-xs border border-surface-border rounded px-2.5 py-1 text-ink-secondary hover:bg-surface-muted hover:border-primary-300"
          >
            <Upload size={12} /> {label ?? 'Upload proof'}
          </button>
          <button
            type="button"
            onClick={() => setLinkMode(true)}
            className="inline-flex items-center gap-1.5 text-xs border border-surface-border rounded px-2.5 py-1 text-ink-secondary hover:bg-surface-muted hover:border-primary-300"
          >
            <LinkIcon size={12} /> Link
          </button>
          <input
            ref={inputRef}
            type="file"
            accept={accept}
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); }}
          />
        </div>
        <p className="text-[11px] text-ink-muted">
          {formats}{maxMb ? ` · max ${maxMb} MB` : ''} — or paste a link for a larger file
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {errorCard}
      {body}
    </div>
  );
}
