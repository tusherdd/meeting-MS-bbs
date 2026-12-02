import { nameScore, nameTokens, normalizeTokens } from './officer-matcher';
import { similarity } from './similarity';

/**
 * v1.24 part 3 (SPEC.md §6.12, §6.15): matches a notice line with the guest directory "অতিথি তালিকা".
 * Runs AFTER the officer matching, only for lines without a sure officer. Pure; the directory never
 * leaves the server (and the response carries no email or phone).
 *
 * - The whole line equal to a stored name (normalized: "পরিকল্পনা মন্ত্রণালয়ের একজন প্রতিনিধি") → sure.
 * - A line with a person's name: the same name window as the officer matcher (honorifics and "মো"
 *   ignored) + 0.10 when the entry's designation is in the line + 0.05 for its organization.
 * - A line without a name (a description): the whole line against the stored name.
 * - sure: best name ≥ 0.90 (or ≥ 0.80 with the designation) and ≥ 0.08 ahead of the second;
 *   maybe: up to 3 with name ≥ 0.60 (same thresholds as the officers). Group lines never match.
 */
export interface GuestRecord {
  id: string;
  name: string;
  designation: string | null;
  organization: string | null;
}

export interface GuestCandidate {
  guest: GuestRecord;
  score: number;
}

export type GuestLineMatch =
  | { status: 'sure'; candidate: GuestCandidate }
  | { status: 'maybe'; candidates: GuestCandidate[] }
  | { status: 'none' };

const SURE_NAME_SCORE = 0.9;
const SURE_NAME_WITH_DESIGNATION = 0.8;
const SURE_MARGIN = 0.08;
const MAYBE_NAME_SCORE = 0.6;
const MAX_MAYBE = 3;
const DESIGNATION_BOOST = 0.1;
const ORGANIZATION_BOOST = 0.05;

interface PreparedGuest {
  guest: GuestRecord;
  whole: string;
  name: string[];
  designation: string[];
  organization: string[];
}

export interface GuestIndex {
  guests: PreparedGuest[];
}

export function buildGuestIndex(
  guests: ReadonlyArray<GuestRecord>,
): GuestIndex {
  return {
    guests: guests.map((guest) => ({
      guest,
      whole: normalizeTokens(guest.name).join(''),
      name: nameTokens(guest.name),
      designation: guest.designation ? normalizeTokens(guest.designation) : [],
      organization: guest.organization
        ? normalizeTokens(guest.organization)
        : [],
    })),
  };
}

/** The tokens of `part` occur in `line` as one run. */
function contains(line: string[], part: string[]): boolean {
  if (part.length === 0 || part.length > line.length) return false;
  for (let i = 0; i + part.length <= line.length; i++)
    if (part.every((t, k) => line[i + k] === t)) return true;
  return false;
}

const round = (n: number) => Math.round(n * 100) / 100;

export function matchGuestLine(
  input: { text: string; hasName: boolean; isGroup: boolean },
  index: GuestIndex,
): GuestLineMatch {
  if (input.isGroup || index.guests.length === 0) return { status: 'none' };
  const tokens = normalizeTokens(input.text);
  const whole = tokens.join('');
  const exact = index.guests.filter((g) => g.whole !== '' && g.whole === whole);
  if (exact.length === 1)
    return { status: 'sure', candidate: { guest: exact[0].guest, score: 1 } };

  const line = nameTokens(input.text);
  const scored = index.guests
    .map((g) => {
      const name = input.hasName
        ? nameScore(line, g.name)
        : similarity(whole, g.whole);
      const designationMatch = contains(tokens, g.designation);
      const score =
        name +
        (designationMatch ? DESIGNATION_BOOST : 0) +
        (contains(tokens, g.organization) ? ORGANIZATION_BOOST : 0);
      return { g, name: round(name), score: round(score), designationMatch };
    })
    .filter((c) => c.name >= MAYBE_NAME_SCORE)
    .sort((a, b) => b.score - a.score || b.name - a.name);
  if (scored.length === 0) return { status: 'none' };
  const [best, second] = scored;
  const clearLead = !second || best.score - second.score >= SURE_MARGIN;
  const strong =
    best.name >= SURE_NAME_SCORE ||
    (best.name >= SURE_NAME_WITH_DESIGNATION && best.designationMatch);
  if (clearLead && strong)
    return {
      status: 'sure',
      candidate: { guest: best.g.guest, score: best.score },
    };
  return {
    status: 'maybe',
    candidates: scored
      .slice(0, MAX_MAYBE)
      .map((c) => ({ guest: c.g.guest, score: c.score })),
  };
}
