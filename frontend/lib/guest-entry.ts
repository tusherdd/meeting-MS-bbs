/**
 * A guest officer row of the meeting form (অতিথি কর্মকর্তা, SPEC.md §6.7): same limits as the
 * backend MeetingGuestInputDto. The schema decides when "যোগ করুন" is enabled. The section is optional,
 * so its fields carry no required mark (SPEC.md §13.6a exception).
 *
 * v1.24 part 3 (SPEC.md §6.15): only the name is required (free text, shown exactly as entered);
 * designation, organization and email are optional. A guest is identified by a client `key` (the
 * stored guest's id, or a new key), no longer by the email.
 */
import { z } from "zod";
import { normalizeBangla } from "@/lib/bangla";
import type { MeetingDetail } from "@/lib/types";

export const MAX_GUEST_TEXT = 200;
export const MAX_GUEST_EMAIL = 254;
/** Same limit as the backend. */
export const MAX_GUESTS = 50;

/** Trim and collapse inner whitespace (what is stored). */
export const cleanGuestText = (v: string) => v.trim().replace(/\s+/g, " ");

const guestText = z.string().transform(cleanGuestText).pipe(z.string().min(1).max(MAX_GUEST_TEXT));
const optionalText = z.string().transform(cleanGuestText).pipe(z.string().max(MAX_GUEST_TEXT));

export const guestEntrySchema = z.object({
  name: guestText,
  designation: optionalText,
  organization: optionalText,
  /** v1.24: optional — empty, or a valid address. */
  email: z
    .string()
    .trim()
    .max(MAX_GUEST_EMAIL)
    .pipe(z.union([z.literal(""), z.email()])),
});

/** A guest in the form. */
export interface GuestEntry {
  /** Client key: the stored guest's id, or "new:…" / "notice:<line>". The chair select uses it. */
  key: string;
  /** The stored meeting guest (edit), so the server keeps that row. */
  id?: string;
  /** The guest directory entry (picked in the autocomplete or linked by the notice fill). */
  guestContactId: string | null;
  name: string;
  /** "" = none. */
  designation: string;
  organization: string;
  /** "" = none typed. */
  email: string;
  /** The server holds an address this user may not see (taken from the guest directory). */
  emailHidden: boolean;
  /** Picked from the guest directory in this form: the server may fill a stored address. */
  fromDirectory: boolean;
}

let counter = 0;
export const newGuestKey = () => `new:${Date.now().toString(36)}-${(counter += 1)}`;

/** The chair select stores a guest chair as "guest:<key>" (officer chairs are user ids). */
export const GUEST_CHAIR_PREFIX = "guest:";
export const guestChairValue = (key: string) => `${GUEST_CHAIR_PREFIX}${key}`;

export function guestFromMeeting(g: MeetingDetail["guests"][number]): GuestEntry {
  return {
    key: g.id,
    id: g.id,
    guestContactId: g.guestContactId,
    name: g.name,
    designation: g.designation ?? "",
    organization: g.organization ?? "",
    email: g.email ?? "",
    emailHidden: g.hasEmail && !g.email,
    fromDirectory: false,
  };
}

/** The API input for one guest (empty optional fields → null; a hidden address is never sent). */
export function guestPayload(g: GuestEntry, isChair: boolean) {
  return {
    ...(g.id ? { id: g.id } : {}),
    guestContactId: g.guestContactId,
    name: cleanGuestText(g.name),
    designation: cleanGuestText(g.designation) || null,
    organization: cleanGuestText(g.organization) || null,
    email: g.email.trim().toLowerCase() || null,
    isChair,
  };
}

/**
 * v1.24: the name field of a guest taken from a notice line is the line EXACTLY as written —
 * trimmed, normalizeBangla only (e.g. "পরিকল্পনা মন্ত্রণালয়ের একজন প্রতিনিধি"); never a label built
 * from designation or organization.
 */
export function noticeGuestName(text: string): string {
  return normalizeBangla(text.trim());
}

/** Which "email" text the guest list shows. */
export type GuestEmailState = "email" | "hidden" | "fromDirectory" | "none";
export function guestEmailState(g: GuestEntry): GuestEmailState {
  if (g.email.trim()) return "email";
  if (g.emailHidden) return "hidden";
  if (g.fromDirectory && g.guestContactId) return "fromDirectory";
  return "none";
}
