/**
 * v1.27 part C (SPEC.md §15): pure rules of the Android app's offline meeting copy (unit-tested).
 * Window: from the start of the Dhaka day 7 days ago to the end of the Dhaka day 30 days ahead;
 * cancelled meetings only from today on. At most OFFLINE_MAX_MEETINGS, upcoming first.
 */
import { toDhakaDateTime } from '../../../common/utils/time';
import type { Meeting } from '../entities/meeting.entity';
import type { MeetingGuest } from '../entities/meeting-guest.entity';
import type { MeetingParticipant } from '../entities/meeting-participant.entity';
import { ParticipantRole } from '../enums/participant-role.enum';
import type { User } from '../../users/entities/user.entity';
import type {
  OfflineMeetingDto,
  OfflinePersonDto,
} from './offline-meetings.dto';

export const OFFLINE_DAYS_BACK = 7;
export const OFFLINE_DAYS_AHEAD = 30;
export const OFFLINE_MAX_MEETINGS = 200;
export const OFFLINE_AGENDA_MAX = 600;

export interface OfflineWindow {
  /** Start of the Dhaka day 7 days ago (meetings ending after it are in). */
  from: Date;
  /** Start of the Dhaka day after "30 days ahead" (meetings starting before it are in). */
  to: Date;
  /** Start of today in Dhaka: cancelled meetings that ended before it are left out. */
  today: Date;
  fromDate: string;
  toDate: string;
}

export function offlineWindow(now: Date): OfflineWindow {
  const today = toDhakaDateTime(now).startOf('day');
  const from = today.minus({ days: OFFLINE_DAYS_BACK });
  const lastDay = today.plus({ days: OFFLINE_DAYS_AHEAD });
  return {
    from: from.toJSDate(),
    to: lastDay.plus({ days: 1 }).toJSDate(),
    today: today.toJSDate(),
    fromDate: from.toFormat('yyyy-MM-dd'),
    toDate: lastDay.toFormat('yyyy-MM-dd'),
  };
}

/** The agenda cut to `max` characters (whole code points; "…" when cut). */
export function shortAgenda(
  agenda: string | null,
  max = OFFLINE_AGENDA_MAX,
): string | null {
  const text = agenda?.trim();
  if (!text) return null;
  const chars = Array.from(text);
  return chars.length <= max
    ? text
    : `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`;
}

function person(u: User): OfflinePersonDto {
  return { name: u.nameBn, designation: u.designation?.nameBn ?? null };
}

function guestPerson(g: MeetingGuest): OfflinePersonDto {
  return { name: g.name, designation: g.designation ?? null };
}

const byPriority = (a: MeetingParticipant, b: MeetingParticipant) =>
  (a.user.designation?.priority ?? Number.MAX_SAFE_INTEGER) -
    (b.user.designation?.priority ?? Number.MAX_SAFE_INTEGER) ||
  a.user.nameBn.localeCompare(b.user.nameBn, 'bn');

/**
 * A meeting (with organizer, chair, participants → user → designation and guests loaded) as the
 * offline copy. Only names and designations of the people: never phone, email or ids.
 */
export function toOfflineMeeting(m: Meeting): OfflineMeetingDto {
  const start = toDhakaDateTime(m.startAt);
  const end = toDhakaDateTime(m.endAt);
  const guests = m.guests ?? [];
  const guestChair = guests.find((g) => g.isChair);
  const chair = m.chair
    ? person(m.chair)
    : guestChair
      ? guestPerson(guestChair)
      : null;
  const members = [
    ...(m.participants ?? [])
      .filter(
        (p) =>
          p.role === ParticipantRole.MEMBER &&
          p.userId !== m.organizerId &&
          p.userId !== m.chairId &&
          p.user,
      )
      .sort(byPriority)
      .map((p) => person(p.user)),
    ...guests.filter((g) => !g.isChair).map(guestPerson),
  ];
  return {
    id: m.id,
    title: m.title,
    date: start.toFormat('yyyy-MM-dd'),
    startTime: start.toFormat('HH:mm'),
    endTime: end.toFormat('HH:mm'),
    venue: m.room?.trim() || null,
    status: m.status,
    chair,
    organizer: person(m.organizer),
    members,
    agenda: shortAgenda(m.agenda),
    updatedAt: m.updatedAt,
  };
}
