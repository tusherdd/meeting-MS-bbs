import { normalizeBangla } from '../../../common/utils/bangla';
import { toAsciiDigits } from '../../../common/utils/digits';
import { applyOcrFixes } from '../parse/ocr-fixes';
import { similarity } from './similarity';

/**
 * Matches the people of a notice (distribution lines, the chair) to our officers (v1.21,
 * SPEC.md §6.12). Pure: the caller passes the officer list (active, never SUPER_ADMIN); it is never
 * sent anywhere.
 *
 * - Normalization: "জনাব" / "বেগম" / "ড." etc. removed; "মোঃ" / "মো:" / "মুঃ" / "মোহাম্মদ" /
 *   "মুহাম্মদ" are one token "মো" and then ignored (written or not); normalizeBangla + the OCR fixes;
 *   punctuation → space; spaces collapsed.
 * - Names are compared with the WHOLE line, never with comma-split parts: the line's first tokens
 *   (window of the name's length ± 1, joined without spaces) against the officer's name joined the
 *   same way — so "এইচ, এম, ফিরোজ" equals "এইচ.এম. ফিরোজ" and "এইচএম ফিরোজ".
 * - Score = name similarity (Levenshtein ratio) + 0.10 when a designation of the officer (main or
 *   structured additional charge) is in the line + 0.05 for the wing.
 * - Lines without a name: designation (+ wing when the line names one): exactly ONE officer fits → sure;
 *   v1.24: several → possible matches (one button each); none → unmatched (guest directory next).
 *   Group lines are never matched to one officer (resolveGroup() lists their members instead).
 * - v1.24 normalization: Bangla digits = ASCII digits; spelling variants (সহকারি = সহকারী); a
 *   possessive ending is ignored ("উইংয়ের" / "উইং-এর" = "উইং"); English names and admin-defined wing
 *   aliases count like the Bangla name; a designation misread by OCR is found by similarity (≥ 0.85).
 * - v1.24.1 (owner decision 2026-12-02): a designation counts only as the WHOLE title — never a
 *   shorter word inside a longer one ("পরিচালক" is not found in "প্রকল্প পরিচালক", "সহকারী পরিচালক",
 *   "অতিরিক্ত মহাপরিচালক"). A line whose title is no known designation is matched with the officers'
 *   additional charges (their free-text notes) before the guest directory.
 */

export interface NamedRef {
  id: string;
  nameBn: string;
  nameEn: string;
}

export interface OfficerRecord {
  id: string;
  nameBn: string;
  nameEn: string;
  designation: NamedRef | null;
  wing: NamedRef | null;
  /** Structured additional charges (v1.16); a charge without a wing uses the officer's wing. */
  charges: ReadonlyArray<{ designation: NamedRef; wing: NamedRef | null }>;
  /**
   * v1.24.1: the free-text notes of the additional charges (also of charges that still need review
   * and have no designation), e.g. "প্রকল্প পরিচালক, জিআইএস ও জিওকোড প্রকল্প". Matching only; never
   * sent in a response.
   */
  chargeNotes?: readonly string[];
}

export interface MatchCandidate {
  officer: OfficerRecord;
  /** Name similarity 0..1 (1 for a designation-only match). */
  nameScore: number;
  /** nameScore + boosts; used for ranking. */
  score: number;
  designationMatch: boolean;
  wingMatch: boolean;
}

type UnmatchedReason = 'group' | 'not-found' | 'ambiguous';

type LineMatch =
  | { status: 'sure'; candidate: MatchCandidate }
  | { status: 'maybe'; candidates: MatchCandidate[] }
  | { status: 'unmatched'; reason: UnmatchedReason };

/** A sure name match: at least this similarity … */
const SURE_NAME_SCORE = 0.9;
/** … or at least this with a matching designation. */
const SURE_NAME_WITH_DESIGNATION = 0.8;
/** The best must lead the second by this much (combined score) to be sure. */
const SURE_MARGIN = 0.08;
/** Below this a name is not offered as "maybe". */
const MAYBE_NAME_SCORE = 0.6;
const MAX_MAYBE = 3;
const DESIGNATION_BOOST = 0.1;
const WING_BOOST = 0.05;
/** A name found one token later than the line start (stray OCR token) counts a little less. */
const OFFSET_PENALTY = 0.05;

const HONORIFICS = new Set(
  [
    'জনাব',
    'জনাবা',
    'বেগম',
    'মিসেস',
    'ড',
    'ডঃ',
    'ডা',
    'ডক্টর',
    'প্রফেসর',
    'অধ্যাপক',
    'dr',
    'mr',
    'mrs',
    'ms',
    'engr',
  ].map((s) => applyOcrFixes(s)),
);
/** All spellings of "Mohammad" (after punctuation removal "মোঃ" → "মো"). */
const MOHAMMAD = new Set(
  [
    'মো',
    'মোঃ',
    'মু',
    'মুঃ',
    'মোহাম্মদ',
    'মুহাম্মদ',
    'মোহাম্মাদ',
    'মুহম্মদ',
    'md',
    'mohammad',
    'mohammed',
    'muhammad',
    'mohd',
  ].map((s) => applyOcrFixes(s)),
);
/** Prefixes written with or without a space ("উপ পরিচালক" = "উপপরিচালক"). */
const JOIN_NEXT = new Set(['উপ', 'মহা', 'যুগ্ম'].map((s) => applyOcrFixes(s)));

const PUNCTUATION = /(?:[.,:;()[\]{}"'`‘’“”\-–—।/\\|!?]|ঃ)+/gu;
const JOINERS = /[\u200c\u200d]/g;

/** v1.24: spelling variants written both ways in notices (stored nukta form). */
const VARIANTS = new Map(
  [
    ['সহকারি', 'সহকারী'],
    ['এ্যানালিস্ট', 'এনালিস্ট'],
    ['অ্যানালিস্ট', 'এনালিস্ট'],
  ].map(([a, b]) => [normalizeBangla(a), normalizeBangla(b)] as const),
);
/** "উইংয়ের", "উইংএর", "মহাপরিচালকের" → the word without the possessive ending. */
const POSSESSIVE_END = new RegExp(normalizeBangla('(?:য়ের|এর|ের)$'), 'u');
/** Stand-alone possessive tokens left by "উইং-এর" → "উইং এর". */
const POSSESSIVE_TOKEN = new Set(['এর', 'র'].map((s) => normalizeBangla(s)));

function normalizeWord(word: string): string {
  const w = VARIANTS.get(word) ?? word;
  // Only longer words: a short name such as "শের" stays as written.
  if ([...w].length > 4 && POSSESSIVE_END.test(w))
    return w.replace(POSSESSIVE_END, '');
  return w;
}

/** Normalized tokens of a text (see the file comment). */
export function normalizeTokens(text: string): string[] {
  const words = toAsciiDigits(applyOcrFixes(text))
    .replace(JOINERS, '')
    .toLowerCase()
    .replace(PUNCTUATION, ' ')
    .split(/\s+/u)
    .filter((w) => w && !POSSESSIVE_TOKEN.has(w))
    .map(normalizeWord);
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (JOIN_NEXT.has(w) && i + 1 < words.length) {
      words[i + 1] = w + words[i + 1];
      continue;
    }
    out.push(w);
  }
  return out;
}

/**
 * v1.24.1: words that make a longer title out of a designation ("প্রকল্প পরিচালক", "সহকারী পরিচালক",
 * "সিনিয়র প্রোগ্রামার", "অতিরিক্ত মহাপরিচালক"). A designation found right after one of them (in the
 * same comma part) is a different title and does not count. "উপ", "যুগ্ম", "মহা" are joined to the
 * next word by normalizeTokens, so "উপ-প্রকল্প" arrives as one token: a joined prefix counts too.
 */
const TITLE_PREFIXES = new Set(
  [
    'প্রকল্প',
    'সহকারী',
    'সিনিয়র',
    'জুনিয়র',
    'অতিরিক্ত',
    'উপ',
    'যুগ্ম',
    'মহা',
    'প্রধান',
    'সহযোগী',
    'project',
    'assistant',
    'senior',
    'junior',
    'additional',
    'deputy',
    'joint',
    'chief',
    'associate',
  ].map((w) => normalizeWord(applyOcrFixes(w).toLowerCase())),
);

function isTitlePrefix(token: string): boolean {
  if (TITLE_PREFIXES.has(token)) return true;
  for (const p of JOIN_NEXT)
    if (token.startsWith(p) && TITLE_PREFIXES.has(token.slice(p.length)))
      return true;
  return false;
}

/**
 * v1.24.1: tokens of a text plus the indexes where a new comma part starts, so a word of the previous
 * part ("…, জিআইএস প্রকল্প, পরিচালক") is never taken as a title prefix.
 */
function segmentTokens(text: string): {
  tokens: string[];
  starts: Set<number>;
} {
  const tokens: string[] = [];
  const starts = new Set<number>();
  for (const part of text.split(/[,;:।]/u)) {
    starts.add(tokens.length);
    tokens.push(...normalizeTokens(part));
  }
  return { tokens, starts };
}

/** Name tokens: without honorifics and without "মো" (written or not, it is the same person). */
export function nameTokens(text: string): string[] {
  return normalizeTokens(text).filter(
    (t) => !HONORIFICS.has(t) && !MOHAMMAD.has(t),
  );
}

interface Span {
  id: string;
  start: number;
  end: number;
}

interface PreparedRef {
  id: string;
  variants: string[][];
}

function prepareRef(ref: NamedRef, extra: readonly string[] = []): PreparedRef {
  return {
    id: ref.id,
    variants: [ref.nameBn, ref.nameEn, ...extra]
      .map(normalizeTokens)
      .filter((v) => v.length > 0),
  };
}

/**
 * Ids of the refs whose name occurs in the line as whole tokens; a name inside a longer found name is
 * ignored. v1.24.1: with `titles` (designations), a name right after a title prefix of the same comma
 * part is part of a longer title and ignored too.
 */
function findRefs(
  tokens: string[],
  refs: PreparedRef[],
  titles?: { starts: Set<number> },
): Set<string> {
  const spans: Span[] = [];
  for (const ref of refs) {
    for (const v of ref.variants) {
      for (let i = 0; i + v.length <= tokens.length; i++) {
        if (!v.every((t, k) => tokens[i + k] === t)) continue;
        if (
          titles &&
          i > 0 &&
          !titles.starts.has(i) &&
          isTitlePrefix(tokens[i - 1])
        )
          continue;
        spans.push({ id: ref.id, start: i, end: i + v.length });
      }
    }
  }
  const kept = spans.filter(
    (s) =>
      !spans.some(
        (o) =>
          o !== s &&
          o.start <= s.start &&
          s.end <= o.end &&
          o.end - o.start > s.end - s.start,
      ),
  );
  return new Set(kept.map((s) => s.id));
}

interface PreparedOfficer {
  officer: OfficerRecord;
  names: string[][];
  /** (designation, wing) pairs: the main one and every charge (wing defaults to the main wing). */
  posts: Array<{ designationId: string; wingId: string | null }>;
  /** v1.24.1: normalized tokens (with comma parts) of the additional-charge notes. */
  notes: Array<{ tokens: string[]; starts: Set<number> }>;
}

export interface OfficerIndex {
  officers: PreparedOfficer[];
  designations: PreparedRef[];
  wings: PreparedRef[];
  /** v1.24: the refs themselves (labels of group cards). */
  designationRefs: Map<string, NamedRef>;
  wingRefs: Map<string, NamedRef>;
}

/**
 * v1.24: `wingAliases` = extra names of a wing (admin page "অন্য নাম"), by wing id. They are searched
 * like the Bangla and English names.
 */
export function buildOfficerIndex(
  officers: ReadonlyArray<OfficerRecord>,
  wingAliases: ReadonlyMap<string, readonly string[]> = new Map(),
): OfficerIndex {
  const designations = new Map<string, NamedRef>();
  const wings = new Map<string, NamedRef>();
  const prepared = officers.map((officer) => {
    const posts: PreparedOfficer['posts'] = [];
    if (officer.designation) {
      designations.set(officer.designation.id, officer.designation);
      posts.push({
        designationId: officer.designation.id,
        wingId: officer.wing?.id ?? null,
      });
    }
    if (officer.wing) wings.set(officer.wing.id, officer.wing);
    for (const c of officer.charges) {
      designations.set(c.designation.id, c.designation);
      if (c.wing) wings.set(c.wing.id, c.wing);
      posts.push({
        designationId: c.designation.id,
        wingId: c.wing?.id ?? officer.wing?.id ?? null,
      });
    }
    return {
      officer,
      names: [nameTokens(officer.nameBn), nameTokens(officer.nameEn)].filter(
        (n) => n.length > 0,
      ),
      posts,
      notes: (officer.chargeNotes ?? [])
        .map(segmentTokens)
        .filter((n) => n.tokens.length > 0),
    };
  });
  return {
    officers: prepared,
    designations: [...designations.values()].map((d) => prepareRef(d)),
    wings: [...wings.values()].map((w) => prepareRef(w, wingAliases.get(w.id))),
    designationRefs: designations,
    wingRefs: wings,
  };
}

/**
 * v1.24: designations named in a text — whole tokens, else the closest name by similarity (OCR).
 * v1.24.1: only whole titles (see TITLE_PREFIXES).
 */
const FUZZY_DESIGNATION = 0.85;
function findDesignations(
  text: string,
  segment: string | null | undefined,
  index: OfficerIndex,
): Set<string> {
  const { tokens, starts } = segmentTokens(text);
  const exact = findRefs(tokens, index.designations, { starts });
  if (exact.size > 0 || !segment) return exact;
  const joined = normalizeTokens(segment).join('');
  if (!joined) return exact;
  let best: { id: string; score: number } | null = null;
  for (const ref of index.designations) {
    for (const v of ref.variants) {
      const score = similarity(joined, v.join(''));
      if (score >= FUZZY_DESIGNATION && (!best || score > best.score))
        best = { id: ref.id, score };
    }
  }
  return best ? new Set([best.id]) : exact;
}

/** Best similarity of the officer's name with the first tokens of the line (whole line, see top). */
export function nameScore(lineTokens: string[], officerName: string[]): number {
  const name = officerName.join('');
  if (!name || lineTokens.length === 0) return 0;
  let best = 0;
  const n = officerName.length;
  for (let start = 0; start <= 1 && start < lineTokens.length; start++) {
    for (let len = Math.max(1, n - 1); len <= n + 1; len++) {
      if (start + len > lineTokens.length) break;
      const window = lineTokens.slice(start, start + len).join('');
      const s = similarity(window, name) - start * OFFSET_PENALTY;
      if (s > best) best = s;
    }
  }
  return best;
}

interface MatchInput {
  /** The whole cleaned line (or the chair text). */
  text: string;
  /** Whether the line names a person (parser: a name after "জনাব" etc.). */
  hasName: boolean;
  isGroup: boolean;
  /** v1.24: the parsed designation part (for the similarity fallback). */
  designation?: string | null;
}

/** v1.24: at most this many possible matches for a line without a name. */
const MAX_DESIGNATION_MAYBE = 10;

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Words of a charge note that do not tell one project from another: small words and the status words
 * of a charge (SPEC.md §6.2 examples "বিকল্প", "চলতি দায়িত্ব").
 */
const FILLER = new Set(
  [
    'ও',
    'এবং',
    'and',
    'of',
    'the',
    '&',
    'চলতি',
    'দায়িত্ব',
    'অতিরিক্ত',
    'বিকল্প',
    'ভারপ্রাপ্ত',
  ].map((w) => normalizeWord(applyOcrFixes(w).toLowerCase())),
);
/** Share of a note's other words (the project / office) that must be in the line. */
const NOTE_FIT = 0.8;

/** The tokens of `run` occur in `tokens` as one whole title (not after a title prefix of the same part). */
function hasWholeTitle(
  tokens: string[],
  starts: Set<number>,
  run: string[],
): number {
  for (let i = 0; i + run.length <= tokens.length; i++) {
    if (!run.every((t, k) => tokens[i + k] === t)) continue;
    if (i > 0 && !starts.has(i) && isTitlePrefix(tokens[i - 1])) continue;
    return i;
  }
  return -1;
}

/**
 * v1.24.1: a line without a name whose title is no known designation ("প্রকল্প পরিচালক, জিআইএস ও
 * জিওকোড প্রকল্প, কম্পিউটার উইং"): an officer fits when one of their additional-charge notes holds the
 * title as a whole title and at least 80 % of the note's other words are in the line (so another
 * project's director does not fit). One officer → sure; several → possible; none → not-found (then
 * the guest directory).
 */
function matchChargeNotes(input: MatchInput, index: OfficerIndex): LineMatch {
  const title = normalizeTokens(input.designation ?? '');
  if (title.length === 0) return { status: 'unmatched', reason: 'not-found' };
  const lineWords = new Set(normalizeTokens(input.text));
  const fits = index.officers.filter((o) =>
    o.notes.some((n) => {
      const at = hasWholeTitle(n.tokens, n.starts, title);
      if (at < 0) return false;
      const rest = n.tokens
        .filter((_, k) => k < at || k >= at + title.length)
        .filter((t) => !FILLER.has(t));
      if (rest.length === 0) return true;
      const found = rest.filter((t) => lineWords.has(t)).length;
      return found / rest.length >= NOTE_FIT;
    }),
  );
  if (fits.length === 0) return { status: 'unmatched', reason: 'not-found' };
  const wings = findRefs(normalizeTokens(input.text), index.wings);
  const candidate = (o: PreparedOfficer): MatchCandidate => ({
    officer: o.officer,
    nameScore: 1,
    score: 1,
    designationMatch: true,
    wingMatch: o.posts.some((p) => p.wingId !== null && wings.has(p.wingId)),
  });
  if (fits.length === 1)
    return { status: 'sure', candidate: candidate(fits[0]) };
  return {
    status: 'maybe',
    candidates: fits
      .slice()
      .sort((a, b) => a.officer.nameBn.localeCompare(b.officer.nameBn, 'bn'))
      .slice(0, MAX_DESIGNATION_MAYBE)
      .map(candidate),
  };
}

export function matchLine(input: MatchInput, index: OfficerIndex): LineMatch {
  if (input.isGroup) return { status: 'unmatched', reason: 'group' };
  const tokens = normalizeTokens(input.text);
  const designations = findDesignations(input.text, input.designation, index);
  const wings = findRefs(tokens, index.wings);

  const flags = (o: PreparedOfficer) => {
    const designationMatch = o.posts.some((p) =>
      designations.has(p.designationId),
    );
    const wingMatch = o.posts.some(
      (p) =>
        p.wingId !== null &&
        wings.has(p.wingId) &&
        (designations.size === 0 || designations.has(p.designationId)),
    );
    return { designationMatch, wingMatch };
  };

  if (!input.hasName) {
    // v1.24.1: a title that is no known designation → the additional-charge notes.
    if (designations.size === 0) return matchChargeNotes(input, index);
    const fits = index.officers.filter((o) =>
      o.posts.some(
        (p) =>
          designations.has(p.designationId) &&
          (wings.size === 0 || (p.wingId !== null && wings.has(p.wingId))),
      ),
    );
    if (fits.length === 0) return { status: 'unmatched', reason: 'not-found' };
    if (fits.length > 1)
      // v1.24: several officers fit → one button each.
      return {
        status: 'maybe',
        candidates: fits
          .slice()
          .sort((a, b) =>
            a.officer.nameBn.localeCompare(b.officer.nameBn, 'bn'),
          )
          .slice(0, MAX_DESIGNATION_MAYBE)
          .map((o) => ({
            officer: o.officer,
            nameScore: 1,
            score: 1,
            ...flags(o),
            designationMatch: true,
          })),
      };
    const f = flags(fits[0]);
    return {
      status: 'sure',
      candidate: {
        officer: fits[0].officer,
        nameScore: 1,
        score: 1,
        ...f,
        designationMatch: true,
      },
    };
  }

  const line = nameTokens(input.text);
  const scored: MatchCandidate[] = index.officers
    .map((o) => {
      const ns = Math.max(0, ...o.names.map((n) => nameScore(line, n)));
      const f = flags(o);
      const score =
        ns +
        (f.designationMatch ? DESIGNATION_BOOST : 0) +
        (f.wingMatch ? WING_BOOST : 0);
      return {
        officer: o.officer,
        nameScore: round(ns),
        score: round(score),
        ...f,
      };
    })
    .filter((c) => c.nameScore >= MAYBE_NAME_SCORE)
    .sort((a, b) => b.score - a.score || b.nameScore - a.nameScore);

  if (scored.length === 0) return { status: 'unmatched', reason: 'not-found' };
  const [best, second] = scored;
  const clearLead = !second || best.score - second.score >= SURE_MARGIN;
  const strongName =
    best.nameScore >= SURE_NAME_SCORE ||
    (best.nameScore >= SURE_NAME_WITH_DESIGNATION && best.designationMatch);
  if (clearLead && strongName) return { status: 'sure', candidate: best };
  return { status: 'maybe', candidates: scored.slice(0, MAX_MAYBE) };
}

/**
 * v1.24: the members of a group line ("<designation> (সকল), <wing>", "সকল <designation>",
 * "<wing>-এর সকল কর্মকর্তা"): every active officer with a post (main or additional charge) of that
 * designation in that wing. No designation = every officer of the wing; no wing = the whole office.
 * Null when neither a designation nor a wing could be found (stays an unmatched group).
 */
export function resolveGroup(
  input: { text: string; designation: string | null; wing: string | null },
  index: OfficerIndex,
): {
  designation: NamedRef | null;
  wing: NamedRef | null;
  members: OfficerRecord[];
} | null {
  const designationIds = input.designation
    ? findDesignations(input.designation, input.designation, index)
    : new Set<string>();
  const wingIds = findRefs(
    normalizeTokens(input.wing ?? input.text),
    index.wings,
  );
  if (input.designation && designationIds.size === 0) return null;
  if (designationIds.size === 0 && wingIds.size === 0) return null;
  const members = index.officers
    .filter((o) =>
      o.posts.some(
        (p) =>
          (designationIds.size === 0 || designationIds.has(p.designationId)) &&
          (wingIds.size === 0 || (p.wingId !== null && wingIds.has(p.wingId))),
      ),
    )
    .map((o) => o.officer)
    .sort((a, b) => a.nameBn.localeCompare(b.nameBn, 'bn'));
  const first = <T>(ids: Set<string>, refs: Map<string, T>) => {
    const [id] = [...ids];
    return id ? (refs.get(id) ?? null) : null;
  };
  return {
    designation: first(designationIds, index.designationRefs),
    wing: first(wingIds, index.wingRefs),
    members,
  };
}
