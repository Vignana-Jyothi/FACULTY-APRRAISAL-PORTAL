/**
 * Canonical matching key for a title (owner, 2026-12-03).
 *
 * Projects, patents and publications are matched ACROSS faculty by their title
 * (co-authored paper, multi-investigator project): the investigator derivation
 * and the title-grouped reports all key on this. Raw titles vary in case,
 * spacing and punctuation — "IoT-Based System." vs "iot based system" — so a
 * single canonical key folds those away:
 *   - Unicode NFKD + drop combining marks, so accented letters fold to plain
 *     (é → e), and non-breaking / zero-width spaces become ordinary ones;
 *   - every run of non-letter/digit characters (punctuation, hyphens, any
 *     whitespace) collapses to one space, which also keeps word boundaries
 *     (so "COVID-19" → "covid 19", never "covid19");
 *   - trimmed and lowercased.
 *
 * Two titles are "the same item" iff their keys are equal. This is a matching
 * key only — the display title is always the raw text, never this. Mirror any
 * change in frontend/src/utils/titleKey.ts.
 */
export function titleKey(t: unknown): string {
  return String(t ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}
