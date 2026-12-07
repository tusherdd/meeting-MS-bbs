import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { MailService } from '../mail/mail.service';
import {
  guestMeetingMail,
  type GuestMailKind,
} from '../mail/templates/mail-templates';
import { NotificationType } from '../notifications/enums/notification-type.enum';
import { NotificationsService } from '../notifications/notifications.service';
import {
  formatDhakaRange,
  NO_VENUE_BN,
  organizerLabelBn,
} from './meeting-format';

/** What the notices need about a meeting. */
export interface MeetingInfo {
  id: string;
  title: string;
  agenda: string | null;
  startAt: Date;
  endAt: Date;
  room: string | null;
  onlineLink: string | null;
  organizerNameBn: string;
  organizerDesignationBn: string | null;
  /** Organizer's current wing: what notices show as "আয়োজক" (v1.9; no wing → designation). */
  organizerWingBn: string | null;
  /** "name, designation" of the chair (officer or guest); null = no chair. */
  chairLine: string | null;
  /**
   * The designation the meeting is "led" by (SPEC.md §6.4 conflict notice): the internal chair's,
   * or the organizer's when the chair is a guest officer or there is no chair.
   */
  leadDesignationBn: string | null;
}

/** One side of a conflict notice (v1.12: either meeting may be the "lower" one). */
export interface ConflictNoticeMeeting {
  id: string;
  title: string;
  startAt: Date;
  endAt: Date;
  organizerId: string;
  /** Internal chair's designation, else the organizer's (SPEC.md §6.4). */
  leadDesignationBn: string | null;
  /** The meeting's people: only they may read its title in the other side's notice. */
  peopleIds: ReadonlySet<string>;
}

export interface MeetingChange {
  label: string;
  before: string;
  after: string;
}

/** A guest officer as the notices need it. */
interface GuestRecipient {
  name: string;
  /** v1.24: optional — a guest without an email gets no mail (SPEC.md §6.7). */
  email: string | null;
}

const link = (id: string) => `/meetings/${id}`;

/** "আয়োজক: <wing>" (or the designation when the organizer has no wing), v1.9. */
function organizerLine(m: MeetingInfo): string {
  return `আয়োজক: ${organizerLabelBn(m.organizerWingBn, m.organizerDesignationBn)}`;
}

function detailLines(m: MeetingInfo): string[] {
  return [
    `সময়: ${formatDhakaRange(m.startAt, m.endAt)}`,
    m.room ? `স্থান: ${m.room}` : NO_VENUE_BN,
    ...(m.onlineLink ? [`Online Link: ${m.onlineLink}`] : []),
    organizerLine(m),
  ];
}

/**
 * v1.26: the short phone text (SPEC.md §6.5): meeting title, date/time, venue — one per line.
 * Also used by the reminders (MeetingReminderService).
 */
export function pushSummary(m: {
  title: string;
  startAt: Date;
  endAt: Date;
  room: string | null;
}): string {
  return [
    m.title,
    formatDhakaRange(m.startAt, m.endAt),
    m.room ? `স্থান: ${m.room}` : NO_VENUE_BN,
  ].join('\n');
}

/** "রহিম", "রহিম ও করিম", "রহিম, করিম ও জামাল" */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} ও ${names[names.length - 1]}`;
}

/**
 * Bangla meeting notices (in-app + e-mail via NotificationsService; guest officers by e-mail
 * only, through the outbox), times in Asia/Dhaka. All calls run inside the caller's
 * transaction, so a rolled-back change sends nothing.
 */
@Injectable()
export class MeetingNotifierService {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
  ) {}

  invited(
    manager: EntityManager,
    m: MeetingInfo,
    userIds: string[],
  ): Promise<void> {
    return this.notifications.notify(
      userIds,
      {
        type: NotificationType.MEETING_INVITED,
        title: `সভার আমন্ত্রণ: ${m.title}`,
        body: [
          'আপনাকে একটি সভায় আমন্ত্রণ জানানো হয়েছে।',
          ...detailLines(m),
        ].join('\n'),
        link: link(m.id),
        push: { title: 'সভার আমন্ত্রণ', body: pushSummary(m), meetingId: m.id },
      },
      undefined,
      manager,
    );
  }

  updated(
    manager: EntityManager,
    m: MeetingInfo,
    userIds: string[],
    changes: MeetingChange[],
  ): Promise<void> {
    if (changes.length === 0) return Promise.resolve();
    return this.notifications.notify(
      userIds,
      {
        type: NotificationType.MEETING_UPDATED,
        title: `সভায় পরিবর্তন: ${m.title}`,
        body: [
          'যে সভায় আপনি আমন্ত্রিত, তাতে পরিবর্তন করা হয়েছে:',
          ...changes.map((c) => `${c.label}: ${c.before} → ${c.after}`),
          ...detailLines(m),
        ].join('\n'),
        link: link(m.id),
        push: {
          title: 'সভায় পরিবর্তন',
          body: pushSummary(m),
          meetingId: m.id,
        },
      },
      undefined,
      manager,
    );
  }

  removed(
    manager: EntityManager,
    m: MeetingInfo,
    userIds: string[],
  ): Promise<void> {
    return this.notifications.notify(
      userIds,
      {
        type: NotificationType.MEETING_REMOVED,
        title: `সভার অংশগ্রহণকারী তালিকা থেকে বাদ: ${m.title}`,
        body: [
          'আপনাকে এই সভার অংশগ্রহণকারী তালিকা থেকে বাদ দেওয়া হয়েছে; আপনার উপস্থিতির প্রয়োজন নেই।',
          `সময়: ${formatDhakaRange(m.startAt, m.endAt)}`,
          organizerLine(m),
        ].join('\n'),
        link: null, // they can no longer open the meeting
        push: {
          title: 'সভা থেকে বাদ',
          body: `${m.title}\n${formatDhakaRange(m.startAt, m.endAt)}`,
          meetingId: m.id,
          url: '/notifications',
        },
      },
      undefined,
      manager,
    );
  }

  cancelled(
    manager: EntityManager,
    m: MeetingInfo,
    userIds: string[],
    reason: string,
  ): Promise<void> {
    return this.notifications.notify(
      userIds,
      {
        type: NotificationType.MEETING_CANCELLED,
        title: `সভা বাতিল: ${m.title}`,
        body: [
          'নিচের সভাটি বাতিল করা হয়েছে।',
          `সময়: ${formatDhakaRange(m.startAt, m.endAt)}`,
          `বাতিলের কারণ: ${reason}`,
          organizerLine(m),
        ].join('\n'),
        link: link(m.id),
        push: {
          title: 'সভা বাতিল',
          body: `${m.title}\n${formatDhakaRange(m.startAt, m.endAt)}`,
          meetingId: m.id,
        },
      },
      undefined,
      manager,
    );
  }

  /**
   * SPEC.md §6.3 (v1.5): an officer other than the organizer became the chair, so the meeting
   * took the chair's designation priority. Separate from the invitation; no priority number.
   */
  chairAssigned(
    manager: EntityManager,
    m: MeetingInfo,
    chairId: string,
  ): Promise<void> {
    return this.notifications.notify(
      [chairId],
      {
        type: NotificationType.MEETING_CHAIR_ASSIGNED,
        title: `সভাপতি: ${m.title}`,
        body: `আপনাকে “${m.title}” সভার সভাপতি করা হয়েছে, তাই সভাটি আপনার পদবির অগ্রাধিকার পেয়েছে। (${formatDhakaRange(m.startAt, m.endAt)})`,
        link: link(m.id),
        push: {
          title: 'সভাপতির দায়িত্ব',
          body: pushSummary(m),
          meetingId: m.id,
        },
      },
      undefined,
      manager,
    );
  }

  /**
   * Two SCHEDULED meetings overlap through shared officers (SPEC.md §6.4, v1.12). Informational,
   * not a cancel request. `lower` is the recipient's meeting as the notice frames it, `higher`
   * the other one (on equal priority each organizer reads about their own meeting). Each
   * recipient gets one notice. The other meeting's title appears only for its own people;
   * everyone else sees "আরেকটি সভা".
   */
  async conflict(
    manager: EntityManager,
    higher: ConflictNoticeMeeting,
    lower: ConflictNoticeMeeting,
    sharedOfficers: ReadonlyArray<{ id: string; nameBn: string }>,
    recipientIds: string[],
  ): Promise<void> {
    const designation =
      higher.leadDesignationBn ?? 'একজন উচ্চতর পদমর্যাদার কর্মকর্তা';
    const when = formatDhakaRange(higher.startAt, higher.endAt);
    for (const recipientId of [...new Set(recipientIds)]) {
      const isOrganizer = recipientId === lower.organizerId;
      const isShared = sharedOfficers.some((o) => o.id === recipientId);
      const others = sharedOfficers
        .filter((o) => o.id !== recipientId)
        .map((o) => o.nameBn);
      // Whose meeting with the other designation it is: "আপনার", "রহিম-এর", "আপনার ও রহিম-এর".
      const whose = isShared
        ? others.length > 0
          ? `আপনার ও ${joinNames(others)}-এর`
          : 'আপনার'
        : `${joinNames(others)}-এর`;
      const other = higher.peopleIds.has(recipientId)
        ? `আরেকটি সভা (“${higher.title}”)`
        : 'আরেকটি সভা';
      const choice = isOrganizer
        ? `আপনি চাইলে আপনার সভা “${lower.title}” বাতিল করতে পারেন অথবা অন্য সিদ্ধান্ত নিতে পারেন।`
        : `আপনি চাইলে “${lower.title}” সভাটি বাতিলের জন্য আয়োজককে বলতে পারেন অথবা অন্য সিদ্ধান্ত নিতে পারেন।`;
      await this.notifications.notify(
        [recipientId],
        {
          type: NotificationType.MEETING_CONFLICT,
          title: `সময় কনফ্লিক্ট: ${lower.title}`,
          body: `সময় কনফ্লিক্ট: একই সময়ে ${whose} ${designation} মহোদয়ের সাথে ${other} আছে (${when})। ${choice}`,
          link: link(lower.id),
          push: { meetingId: lower.id },
        },
        undefined,
        manager,
      );
    }
  }

  /**
   * Guest officers (SPEC.md §6.7): mail only, straight into the outbox (they have no account
   * and no notification email of their own). Respects MAIL_DRY_RUN like every mail.
   */
  async guests(
    manager: EntityManager,
    kind: GuestMailKind,
    m: MeetingInfo,
    guests: readonly GuestRecipient[],
    extra: { changes?: MeetingChange[]; cancelReason?: string } = {},
  ): Promise<void> {
    if (kind === 'updated' && !extra.changes?.length) return;
    for (const guest of guests) {
      if (!guest.email) continue; // v1.24: no address, no mail
      const email = guest.email;
      const content = guestMeetingMail({
        guestName: guest.name,
        kind,
        meeting: {
          title: m.title,
          when: formatDhakaRange(m.startAt, m.endAt),
          room: m.room,
          onlineLink: m.onlineLink,
          agenda: m.agenda,
          organizer: organizerLabelBn(
            m.organizerWingBn,
            m.organizerDesignationBn,
          ),
          chair: m.chairLine,
        },
        changes: extra.changes,
        cancelReason: extra.cancelReason,
      });
      await this.mail.enqueue({ to: email, ...content }, manager);
    }
  }
}
