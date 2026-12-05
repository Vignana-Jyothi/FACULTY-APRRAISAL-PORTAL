import api from './client';

export interface UploadLimits {
  maxMb: number;
  maxBytes: number;
  allowedMime: string[];
}

// Fetched once per session — the limit is server configuration, not something
// the client should hardcode and drift from.
let limitsPromise: Promise<UploadLimits> | null = null;

export const uploadApi = {
  limits: (): Promise<UploadLimits> => {
    if (!limitsPromise) {
      limitsPromise = api.get('/config/uploads')
        .then((r) => r.data as UploadLimits)
        .catch((e) => { limitsPromise = null; throw e; });
    }
    return limitsPromise;
  },

  uploadProof: (file: File, onProgress?: (pct: number) => void) => {
    const fd = new FormData();
    fd.append('file', file);
    return api.post('/uploads/proof', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: (e) => {
        if (onProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100));
      },
    }).then((r) => r.data as { url: string; originalName: string; size: number; mimeType: string });
  },
  deleteProof: (url: string) =>
    api.delete('/uploads/proof', { data: { url } }).then((r) => r.data),

  // Fetch a proof via the authenticated route and return an object URL.
  // Caller must URL.revokeObjectURL() when done.
  viewProof: async (url: string) => {
    const filename = url.split('/').pop() ?? url;
    const blob = await api.get(`/uploads/file/${encodeURIComponent(filename)}`, { responseType: 'blob' }).then((r) => r.data as Blob);
    return URL.createObjectURL(blob);
  },

  // Open a proof in a new tab. External links (Drive etc.) open directly;
  // uploaded files are fetched through the authenticated route first.
  //
  // IMPORTANT: a blob: URL must NOT be opened with `noopener` — Chrome blocks
  // noopener blob popups (the tab shows about:blank#blocked), which the user
  // reads as "could not open the upload" even though the fetch succeeded. If
  // the popup is blocked outright we fall back to a download so the file still
  // reaches the user. Throws on fetch failure so the caller can surface the
  // real reason (see proofErrorMessage).
  openInNewTab: async (url: string) => {
    if (!url.includes('/uploads/')) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    const filename = url.split('/').pop() ?? url;
    const blob = await api.get(`/uploads/file/${encodeURIComponent(filename)}`, { responseType: 'blob' }).then((r) => r.data as Blob);
    const objectUrl = URL.createObjectURL(blob);
    const w = window.open(objectUrl, '_blank');
    if (!w) {
      // Popup blocked — download instead so the proof is still reachable.
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  },

  // Download a proof to disk via the authenticated route, keeping its filename.
  downloadProof: async (url: string) => {
    const filename = url.split('/').pop() ?? 'proof';
    const blob = await api.get(`/uploads/file/${encodeURIComponent(filename)}`, { responseType: 'blob' }).then((r) => r.data as Blob);
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
  },
};

// Turn an upload-route failure into a message that tells the user what to do.
// The serve route distinguishes its failures (uploadController.serveProof) but
// the UI used to collapse them all to a generic string, which hid whether a
// proof was genuinely inaccessible (403) or simply missing on the server (404,
// e.g. a legacy proof with no record, or a file lost from the uploads volume).
export function proofErrorMessage(e: any, verb: 'open' | 'download' = 'open'): string {
  const status = e?.response?.status;
  if (status === 401) return 'Your session expired — sign in again, then retry.';
  if (status === 403) return 'You do not have access to this proof.';
  if (status === 404) return 'This proof file is missing on the server. Ask the faculty to re-upload it.';
  return `Could not ${verb} the file. Please try again.`;
}
