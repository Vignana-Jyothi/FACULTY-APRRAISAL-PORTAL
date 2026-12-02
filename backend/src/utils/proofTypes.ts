import { PROOF_SOURCES } from '../services/proofService';

/**
 * Proof TYPES — named groupings of proof sources (owner, 2026-12-02).
 *
 * Access control does NOT live here. A reviewer reaches a proof only through an
 * explicit ProofAssignment row (per proof, set by the HoD). These types are
 * purely a grouping, used for three convenience features:
 *   1. the "assign all proofs of this type" bulk shortcut on the HoD screen,
 *   2. the analytics scope — a reviewer may read/download the analytics of a
 *      type once they hold at least one assigned proof of it, and
 *   3. the offline backup bundle, which is built per type.
 *
 * The institution assigns proofs by hand, so the segregation here is only a
 * default grouping for the bulk button and the analytics/backup scope; it never
 * decides who may touch a proof. TYPE_SOURCES is PROVISIONAL — overwrite it when
 * the institution confirms which sources belong to which type. Types are plain
 * strings (no Prisma enum), so adding or renaming one is a code-only change.
 */

export const PROOF_TYPES = ['PUBLICATION', 'PATENT', 'PROJECT', 'PARTICIPATION'] as const;
export type ProofType = (typeof PROOF_TYPES)[number];

export const TYPE_LABELS: Record<ProofType, string> = {
  PUBLICATION: 'Publications',
  PATENT: 'Patents / IPR',
  PROJECT: 'Projects',
  PARTICIPATION: 'Faculty participation',
};

/**
 * type id → the PROOF_SOURCES keys it groups (PROVISIONAL — confirm with the
 * institution). A key in no type still has a type of `null` and is simply not
 * offered under a bulk button or a backup; it can still be assigned per-proof.
 * The assertion at the bottom throws at startup if a key here is misspelt or
 * removed, so a mistake can never ship silently.
 */
export const TYPE_SOURCES: Record<ProofType, string[]> = {
  PUBLICATION: ['cat2Journals', 'cat2Conferences', 'cat2ConfBookChapters', 'cat2BookChapters', 'cat2Books'],
  PATENT: ['cat2Patents'],
  PROJECT: ['cat2Projects', 'cat2Consultancy', 'cat2Guidance', 'cat2ResearchGroups'],
  PARTICIPATION: [
    'cat1EContent', 'cat1ICT', 'cat3AdvQual', 'cat3Organised', 'cat3ConferencesAttended',
    'cat3ResourcePerson', 'cat3Editorial', 'cat3IntlTravel', 'cat3Training', 'cat5Awards',
  ],
};

export function isProofType(x: unknown): x is ProofType {
  return typeof x === 'string' && (PROOF_TYPES as readonly string[]).includes(x);
}

export function normalizeTypes(input: unknown): ProofType[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<ProofType>();
  for (const v of input) if (isProofType(v)) seen.add(v);
  return [...seen];
}

// PROOF_SOURCES keys grouped under a type.
export function sourceKeysForType(type: ProofType): string[] {
  return TYPE_SOURCES[type] ?? [];
}

// Section LABELS (as stored on ProofVerification.section) a set of types covers.
export function sectionLabelsForTypes(types: ProofType[]): Set<string> {
  const keys = new Set<string>();
  for (const t of types) for (const k of sourceKeysForType(t)) keys.add(k);
  const labels = new Set<string>();
  for (const src of PROOF_SOURCES) if (keys.has(src.key)) labels.add(src.section);
  return labels;
}

// Reverse: the type a stored section label belongs to, or null if ungrouped.
// Built once from PROOF_SOURCES + TYPE_SOURCES.
const SECTION_TO_TYPE: Map<string, ProofType> = (() => {
  const keyToType = new Map<string, ProofType>();
  for (const t of PROOF_TYPES) for (const k of TYPE_SOURCES[t]) keyToType.set(k, t);
  const m = new Map<string, ProofType>();
  for (const src of PROOF_SOURCES) {
    const t = keyToType.get(src.key);
    if (t) m.set(src.section, t);
  }
  return m;
})();

export function typeForSectionLabel(section: string): ProofType | null {
  return SECTION_TO_TYPE.get(section) ?? null;
}

// All distinct proof-bearing section labels, each with its type (null if ungrouped).
export function allProofSections(): { section: string; type: ProofType | null }[] {
  const seen = new Set<string>();
  const out: { section: string; type: ProofType | null }[] = [];
  for (const src of PROOF_SOURCES) {
    if (seen.has(src.section)) continue;
    seen.add(src.section);
    out.push({ section: src.section, type: typeForSectionLabel(src.section) });
  }
  return out;
}

/**
 * Assignable proof GROUPS (owner, 2026-12-02). The HoD assigns reviewers ONLY
 * these five groups; every other proof section (1.4, 1.5, 2.7, 2.8, 3.1, 3.2,
 * 3.5, 3.6, 5.2 …) is HoD-only and never offered on the board. A group expands
 * to the PROOF_SOURCES section labels it covers; assignment is still stored per
 * section (ProofSectionAssignment), so one section = one reviewer and the
 * reviewer scope in verificationController is unchanged. `type` is only the
 * label/backup grouping; it never gates access.
 */
export const PROOF_GROUPS = [
  {
    group: 'PUBLICATIONS',
    label: 'Publications',
    detail: '2.1-A Journals · 2.1-B Conferences · 2.1-C Conference Book Chapters · 2.3 Book Chapters & Books',
    type: 'PUBLICATION' as ProofType,
    sections: ['2.1-A Journals', '2.1-B Conferences', '2.1-C Conference Book Chapters', '2.3 Book Chapters', '2.3 Books'],
  },
  {
    group: 'PATENTS',
    label: 'Patents / IPR',
    detail: '2.4 Patents / IPR',
    type: 'PATENT' as ProofType,
    sections: ['2.4 Patents / IPR'],
  },
  {
    group: 'PROJECTS',
    label: 'Sponsored Projects',
    detail: '2.5 Sponsored Projects',
    type: 'PROJECT' as ProofType,
    sections: ['2.5 Sponsored Projects'],
  },
  {
    group: 'CONSULTANCY',
    label: 'Consultancy',
    detail: '2.6 Consultancy',
    type: 'PROJECT' as ProofType,
    sections: ['2.6 Consultancy'],
  },
  {
    group: 'PARTICIPATION',
    label: 'Faculty Participation',
    detail: 'Conferences Attended · 3.3 Resource Person · 3.4 Editorial / Review Roles',
    type: 'PARTICIPATION' as ProofType,
    sections: ['Conferences Attended (Cat 3)', '3.3 Resource Person', '3.4 Editorial / Review Roles'],
  },
] as const;

export type ProofGroupId = (typeof PROOF_GROUPS)[number]['group'];

const GROUP_BY_ID = new Map<string, (typeof PROOF_GROUPS)[number]>(PROOF_GROUPS.map((g) => [g.group, g]));

export function isProofGroupId(x: unknown): x is ProofGroupId {
  return typeof x === 'string' && GROUP_BY_ID.has(x);
}

// The section labels one or more groups expand to (deduped, unknown ids dropped).
export function sectionsForGroups(groups: string[]): string[] {
  const out = new Set<string>();
  for (const g of groups) {
    const def = GROUP_BY_ID.get(g);
    if (def) for (const s of def.sections) out.add(s);
  }
  return [...out];
}

// The group a stored section label belongs to, or null if it is HoD-only.
const SECTION_TO_GROUP = new Map<string, ProofGroupId>();
for (const g of PROOF_GROUPS) for (const s of g.sections) SECTION_TO_GROUP.set(s, g.group);
export function groupForSectionLabel(section: string): ProofGroupId | null {
  return SECTION_TO_GROUP.get(section) ?? null;
}

// ─── startup integrity check ────────────────────────────────────────────────
const KNOWN_KEYS = new Set(PROOF_SOURCES.map((s) => s.key));
for (const [type, keys] of Object.entries(TYPE_SOURCES)) {
  for (const k of keys) {
    if (!KNOWN_KEYS.has(k)) {
      throw new Error(`proofTypes: type ${type} maps unknown proof source "${k}"`);
    }
  }
}
const KNOWN_SECTIONS = new Set(PROOF_SOURCES.map((s) => s.section));
for (const g of PROOF_GROUPS) {
  for (const s of g.sections) {
    if (!KNOWN_SECTIONS.has(s)) {
      throw new Error(`proofTypes: group ${g.group} maps unknown section "${s}"`);
    }
  }
}
