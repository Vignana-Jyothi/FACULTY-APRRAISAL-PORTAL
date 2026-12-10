import prisma from './prismaClient';

// A proof pointer is the URL string a category row stores for an uploaded file.
// Internal uploads look like "/uploads/file/<uuid>-<name>"; a pasted link
// (Google Drive etc.) is an absolute http(s) URL and is never an uploaded file.
// The bug this guards against: the file (and its UploadedFile row) is gone, but
// a submission still points at it — opening it then 404s ("please upload again").
// We treat such a pointer as dead and clear it, so the field shows an empty
// "Upload proof" slot instead of a broken link.
const PROOF_URL_RE = /\/uploads\/file\/([^/?#"'\\]+)$/;

/** The stored filename inside an internal proof URL, or null for links / non-proofs. */
export function proofFilename(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const m = url.trim().match(PROOF_URL_RE);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/** Walk any object/array and collect the filenames of every internal proof URL. */
export function collectProofFilenames(obj: unknown, out: Set<string> = new Set()): Set<string> {
  if (!obj || typeof obj !== 'object') return out;
  if (Array.isArray(obj)) {
    for (const v of obj) collectProofFilenames(v, out);
    return out;
  }
  for (const v of Object.values(obj as Record<string, unknown>)) {
    if (typeof v === 'string') {
      const f = proofFilename(v);
      if (f) out.add(f);
    } else if (v && typeof v === 'object') {
      collectProofFilenames(v, out);
    }
  }
  return out;
}

/**
 * Of the given filenames, those still backed by an UploadedFile row. A pointer
 * whose row is gone is dead — this is exactly the bug: the old delete flow
 * removed the file AND its row, but the submission kept pointing at it.
 *
 * Deliberately keyed on the DB row only, NOT a disk check: a row-missing file is
 * a definitive, permanent deletion, whereas a transient disk/IO miss must never
 * be mistaken for a dead proof (clearing a live pointer would lose it). One
 * DB round-trip.
 */
export async function aliveFilenames(names: Set<string>): Promise<Set<string>> {
  if (names.size === 0) return new Set();
  const rows = await prisma.uploadedFile.findMany({
    where: { filename: { in: [...names] } },
    select: { filename: true },
  });
  return new Set(rows.map((r) => r.filename));
}

/**
 * Null every internal proof URL in `obj` whose file is not in `alive`. Pasted
 * links are always kept. Mutates in place; returns how many were cleared.
 */
export function nullDeadProofUrls(obj: unknown, alive: Set<string>): number {
  let cleared = 0;
  const walk = (o: any): void => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) {
      for (const x of o) walk(x);
      return;
    }
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string') {
        const f = proofFilename(v);
        if (f && !alive.has(f)) {
          (o as Record<string, unknown>)[k] = null;
          cleared++;
        }
      } else if (v && typeof v === 'object') {
        walk(v);
      }
    }
  };
  walk(obj);
  return cleared;
}

/**
 * Clear dead internal proof pointers from an object in place (a serialized
 * submission for the UI, or a categories payload about to be saved). Returns the
 * number cleared. A no-op when the object holds no internal proof URLs.
 */
export async function pruneDeadProofUrls(obj: unknown): Promise<number> {
  const names = collectProofFilenames(obj);
  if (names.size === 0) return 0;
  const alive = await aliveFilenames(names);
  return nullDeadProofUrls(obj, alive);
}
