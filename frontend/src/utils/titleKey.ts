/**
 * Canonical matching key for a title. Mirror of backend/src/utils/titleKey.ts —
 * keep the two identical. Titles are matched across faculty by this key, folding
 * away case, spacing and punctuation. Used for the in-form duplicate check; a
 * display title is always the raw text, never this.
 */
export function titleKey(t: unknown): string {
  return String(t ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}
