// Conditional "mandatory" fields (owner, 2026-12-04). These are surfaced as RED
// text on the row and raised in an alert on submit — they do NOT block saving a
// draft. A field counts as filled when it has a non-empty, non-placeholder value.

const filled = (v: unknown): boolean => {
  if (v === null || v === undefined) return false;
  const s = String(v).trim();
  return s !== '' && s !== 'NONE';
};

// 2.1 journals / conferences — the "core set" required once a paper is
// Published or Indexed; Indexed adds the index and its proof. Book chapters
// (kind 'chapter') carry no status, so nothing is required here.
const PUB_CORE: [string, string][] = [
  ['volume', 'Volume'],
  ['issueNo', 'Issue No'],
  ['pageNos', 'Page Nos'],
  ['dateOfPub', 'Date of Publication'],
  ['publisher', 'Name of the Publisher'],
  ['scope', 'Level of Circulation'],
  ['paperLink', 'Link of the Paper'],
  ['ugcCareListed', 'UGC Care Listed'],
  ['proofFile', 'Proof (1st page)'],
];

export function publicationMandatoryMissing(
  row: any | null | undefined,
  kind: 'journal' | 'conference' | 'chapter',
): string[] {
  if (!row || kind === 'chapter') return [];
  const status = String(row.status ?? '');
  const isPublished = status === 'PUBLISHED' || status === 'INDEXED';
  if (!isPublished) return [];
  const out: string[] = [];
  for (const [key, label] of PUB_CORE) if (!filled(row[key])) out.push(label);
  if (status === 'INDEXED') {
    if (!filled(row.indexed)) out.push('Indexed in');
    if (!filled(row.indexProofFile)) out.push('Index Proof');
  }
  return out;
}

// 2.4 patents — the dates required by the row's status.
export function patentMandatoryMissing(row: any | null | undefined): string[] {
  if (!row) return [];
  const status = String(row.status ?? '');
  if (!status) return [];
  const out: string[] = [];
  if (!filled(row.dateOfFiling)) out.push('Date of Filing');
  if ((status === 'PUBLISHED' || status === 'GRANTED') && !filled(row.dateOfPub)) out.push('Date of Publication');
  if (status === 'GRANTED' && !filled(row.dateOfGrant)) out.push('Date of Grant');
  return out;
}
