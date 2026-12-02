/**
 * v1.21 part 3 (SPEC.md §6.12, §13.6): "fill the meeting form from the notice" — pure mapping of
 * the POST /meetings/notice-extract response into what the meeting form needs. No React here, so
 * the rules are unit-tested (tests/unit/notice-fill.test.ts).
 */
import { isApiError } from "./api";
import { noticeGuestName } from "./guest-entry";
import type {
  NoticeExtractResult,
  NoticeMatchedGuest,
  NoticeMatchedOfficer,
  NoticeUnmatchedReason,
} from "./types";

/** A person as the participant chips need it (same shape as components/meetings/people.ts). */
export interface FillPerson {
  id: string;
  nameBn: string;
  nameEn: string;
  designation: { nameBn: string; nameEn: string } | null;
  wing: { id: string; nameBn: string; nameEn: string } | null;
  photoPath: string | null;
}

/** Form fields the notice may fill, in the form's own names (venue = `room`). */
export const FILL_FIELDS = ["title", "date", "startTime", "endTime", "room", "agenda"] as const;
export type FillField = (typeof FILL_FIELDS)[number];

export type ChairPlan =
  | { kind: "none" }
  | { kind: "sure"; person: FillPerson; text: string }
  | {
      kind: "maybe";
      text: string;
      /** v1.22: the parsed name / designation, for "অতিথি হিসেবে যোগ করুন". */
      name: string | null;
      designation: string | null;
      candidates: FillPerson[];
    }
  | {
      kind: "unmatched";
      text: string;
      name: string | null;
      designation: string | null;
      reason: NoticeUnmatchedReason | null;
    };

/** v1.24 part 3: a guest directory entry offered by the notice (never its email or phone). */
export type FillGuest = NoticeMatchedGuest;

/** v1.24 part 3: a line matched "sure" with the guest directory: added as a guest automatically. */
export interface SureGuestLine {
  line: number;
  text: string;
  guest: FillGuest;
}

/** v1.24: a "sure" distribution line, shown in "নিশ্চিত মিল" with its result. */
export interface SureLine {
  line: number;
  text: string;
  person: FillPerson;
  /** In the form after the fill (added now, or already there). False only when the form was full. */
  added: boolean;
  /** v1.24 part 4: the signatory of the notice (line 0), added as a member. */
  signatory?: boolean;
}

/** v1.24 part 4: a named ref of a group card (designation / wing), both languages. */
export interface FillNamed {
  id: string;
  nameBn: string;
  nameEn: string;
}

/**
 * v1.24 part 4: a group line ("সিস্টেম এনালিস্ট (সকল), কম্পিউটার উইং"): its members are offered with
 * "সবাইকে যোগ করুন (N জন)", never added automatically.
 */
export interface GroupLine {
  line: number;
  text: string;
  designation: FillNamed | null;
  wing: FillNamed | null;
  members: FillPerson[];
}

/** The members a group card may still add: not the organizer, not people already in the form. */
export function groupCandidates(
  group: Pick<GroupLine, "members">,
  excludeIds: readonly string[],
): FillPerson[] {
  const skip = new Set(excludeIds);
  return group.members.filter((m) => !skip.has(m.id));
}

export interface MaybeLine {
  line: number;
  text: string;
  /** v1.22: the parsed name / designation, for "অতিথি হিসেবে যোগ করুন". */
  name: string | null;
  designation: string | null;
  candidates: FillPerson[];
  /** v1.24 part 3: possible guest directory entries ("<name> — অতিথি হিসেবে যোগ করুন"). */
  guestCandidates: FillGuest[];
  /** v1.24 part 4: sent only for arrangements (a suggestion, never added automatically). */
  arrangement: boolean;
}

export interface UnmatchedLine {
  line: number;
  text: string;
  name: string | null;
  designation: string | null;
  reason: NoticeUnmatchedReason;
}

export interface FillPlan {
  method: NoticeExtractResult["method"];
  /** Only the values the notice really had (never null, never empty). */
  values: Partial<Record<FillField, string>>;
  filledFields: FillField[];
  /** "sure" participants to add: without the organizer, people already chosen and repeats. */
  addPeople: FillPerson[];
  chair: ChairPlan;
  /** v1.24: every sure line, for the review section "নিশ্চিত মিল". */
  sure: SureLine[];
  /** v1.24 part 3: sure guest directory matches, added to the guests automatically. */
  guestSure: SureGuestLine[];
  /** v1.24 part 4: group cards. */
  groups: GroupLine[];
  /** v1.24 part 4: a head count named in the notice ("৪০ জনের"). */
  headCount: number | null;
  maybe: MaybeLine[];
  unmatched: UnmatchedLine[];
  /** The counts of the summary box, as the backend sent them. */
  stats: { fields: number; total: number; sure: number; maybe: number; unmatched: number };
  warnings: NoticeExtractResult["warnings"];
  /** Nothing usable at all: no field, no chair, no distribution line. */
  empty: boolean;
}

export function officerToPerson(o: NoticeMatchedOfficer): FillPerson {
  return {
    id: o.id,
    nameBn: o.nameBn,
    nameEn: o.nameEn,
    designation: o.designation
      ? { nameBn: o.designation.nameBn, nameEn: o.designation.nameEn }
      : null,
    wing: o.wing ? { id: o.wing.id, nameBn: o.wing.nameBn, nameEn: o.wing.nameEn } : null,
    photoPath: null,
  };
}

const RESPONSE_FIELD: Record<FillField, keyof NoticeExtractResult["fields"]> = {
  title: "title",
  date: "date",
  startTime: "startTime",
  endTime: "endTime",
  room: "venue",
  agenda: "agenda",
};

/**
 * The fill plan for one response. `existingIds` = participants already in the form; at most
 * `maxPeople` participants in total (the picker's limit) — the sure chair is counted first.
 */
export function planFill(
  res: NoticeExtractResult,
  opts: { organizerId: string; existingIds: readonly string[]; maxPeople: number },
): FillPlan {
  const values: Partial<Record<FillField, string>> = {};
  for (const field of FILL_FIELDS) {
    const raw = res.fields[RESPONSE_FIELD[field]];
    if (typeof raw === "string" && raw.trim() !== "") values[field] = raw.trim();
  }
  const filledFields = FILL_FIELDS.filter((f) => values[f] !== undefined);

  const taken = new Set<string>([opts.organizerId, ...opts.existingIds]);
  const addPeople: FillPerson[] = [];
  const room = () => opts.existingIds.length + addPeople.length < opts.maxPeople;
  const add = (o: NoticeMatchedOfficer) => {
    if (taken.has(o.id) || !room()) return;
    taken.add(o.id);
    addPeople.push(officerToPerson(o));
  };

  let chair: ChairPlan = { kind: "none" };
  const c = res.chair;
  if (c?.status === "sure" && c.match) {
    // The chair select lists only the organizer and the participants, so the chair joins them.
    add(c.match.officer);
    chair = { kind: "sure", person: officerToPerson(c.match.officer), text: c.text };
  } else if (c?.status === "maybe" && c.candidates.length > 0) {
    chair = {
      kind: "maybe",
      text: c.text,
      name: c.name,
      designation: c.designation,
      candidates: c.candidates.map((m) => officerToPerson(m.officer)),
    };
  } else if (c) {
    chair = {
      kind: "unmatched",
      text: c.text,
      name: c.name,
      designation: c.designation,
      reason: c.reason,
    };
  }

  for (const s of res.participants.sure) add(s.match.officer);
  // v1.24 part 4: a sure signatory joins as a member (never the organizer: `taken` holds them).
  const sig = res.signatory;
  const signatoryLines: SureLine[] = [];
  // The organizer is always the logged-in user: a signatory who is the organizer adds nothing.
  if (sig?.status === "sure" && sig.match && sig.match.officer.id !== opts.organizerId) {
    add(sig.match.officer);
    signatoryLines.push({
      line: 0,
      text: sig.text,
      person: officerToPerson(sig.match.officer),
      added: taken.has(sig.match.officer.id),
      signatory: true,
    });
  }
  // `taken` now holds everyone in the form after the fill (the organizer counts as present).
  const sureLines: SureLine[] = [...signatoryLines, ...res.participants.sure.map((s) => ({
    line: s.line,
    text: s.text,
    person: officerToPerson(s.match.officer),
    added: taken.has(s.match.officer.id),
  }))];

  const { sure, maybe, unmatched } = res.participants;
  const guestSure = res.participants.guestSure ?? [];
  const groups = res.participants.groups ?? [];
  const total =
    sure.length + guestSure.length + groups.length + maybe.length + unmatched.length;
  return {
    method: res.method,
    values,
    filledFields,
    addPeople,
    chair,
    sure: sureLines,
    guestSure: guestSure.map((g) => ({ line: g.line, text: g.text, guest: g.match.guest })),
    groups: groups.map((g) => ({
      line: g.line,
      text: g.text,
      designation: g.designationRef,
      wing: g.wingRef,
      members: g.members.map(officerToPerson),
    })),
    headCount: res.headCount ?? null,
    maybe: maybe.map((m) => ({
      line: m.line,
      text: m.text,
      name: m.name,
      designation: m.designation,
      candidates: m.candidates.slice(0, 3).map((x) => officerToPerson(x.officer)),
      guestCandidates: (m.guestCandidates ?? []).slice(0, 3).map((x) => x.guest),
      arrangement: m.arrangement === true,
    })),
    unmatched: unmatched.map((u) => ({
      line: u.line,
      text: u.text,
      name: u.name,
      designation: u.designation,
      reason: u.reason,
    })),
    stats: {
      fields: filledFields.length,
      total,
      sure: sure.length + guestSure.length,
      maybe: maybe.length,
      unmatched: unmatched.length,
    },
    warnings: res.warnings,
    empty: filledFields.length === 0 && !c && total === 0,
  };
}

/**
 * Does the form already hold something the fill would replace? The prefilled date / times of a
 * new meeting do not count (they are defaults, not the user's writing).
 */
export function formHasValues(
  values: { title: string; agenda: string; room: string; chairId: string },
  counts: { people: number; guests: number },
): boolean {
  return (
    values.title.trim() !== "" ||
    values.agenda.trim() !== "" ||
    values.room.trim() !== "" ||
    values.chairId !== "" ||
    counts.people > 0 ||
    counts.guests > 0
  );
}

/** Which message a failed extraction shows. */
export type FillErrorKind = "failed" | "rateLimited" | "unavailable" | "other";

export function fillErrorKind(err: unknown): FillErrorKind {
  if (!isApiError(err)) return "other";
  if (err.status === 429) return "rateLimited";
  if (err.status === 422) return "failed";
  // 404 = an older backend without the route, 403 = this account may not use it.
  if (err.status === 404 || err.status === 403) return "unavailable";
  return "other";
}

/**
 * Guest-officer fields prefilled from a notice line (the email is typed by the user, optional).
 * v1.24 part 3 (SPEC.md §6.15): the name field is the notice text EXACTLY as written (trimmed,
 * normalizeBangla only), e.g. "পরিকল্পনা মন্ত্রণালয়ের একজন প্রতিনিধি"; designation and organization
 * stay empty (optional), so nothing is ever built from them or shown twice.
 */
export function guestPrefill(line: { text: string }): {
  name: string;
  designation: string;
  organization: string;
} {
  return { name: noticeGuestName(line.text), designation: "", organization: "" };
}
