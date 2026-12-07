import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { DataSource, In } from 'typeorm';
import { ScheduledJob } from '../../common/scheduling/scheduled-job';
import { EnvVars } from '../../config/env.validation';
import { ChannelName } from '../notifications/channels/notification-channel';
import { NotificationType } from '../notifications/enums/notification-type.enum';
import { NotificationsService } from '../notifications/notifications.service';
import { MeetingParticipant } from './entities/meeting-participant.entity';
import { ReminderKind } from './entities/meeting-reminder.entity';
import { Meeting } from './entities/meeting.entity';
import { MeetingStatus } from './enums/meeting-status.enum';
import { pushSummary } from './meeting-notifier.service';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** Rows of meetings that started this long ago are no longer needed. */
const KEEP_MS = 7 * DAY_MS;

export const REMINDER_TITLES: Record<ReminderKind, string> = {
  [ReminderKind.DAY_BEFORE]: 'সভার রিমাইন্ডার',
  [ReminderKind.HOUR_BEFORE]: 'সভা শীঘ্রই শুরু হবে',
};

/*
 * Claims due reminders: inserts one row per due meeting and returns only the rows THIS run
 * inserted (ON CONFLICT DO NOTHING), so a reminder is never sent twice. Constant SQL, values
 * as parameters ($1 kind, $2 status, $3 / $4 the start-time window).
 */
const CLAIM_DAY_BEFORE = `
  INSERT INTO meeting_reminders ("meetingId", "kind", "startAt")
  SELECT m.id, $1, m."startAt" FROM meetings m
   WHERE m.status = $2 AND m."startAt" > $3 AND m."startAt" <= $4
     AND m."createdAt" <= m."startAt" - interval '24 hours'
  ON CONFLICT ("meetingId", "kind", "startAt") DO NOTHING
  RETURNING "meetingId"`;

const CLAIM_HOUR_BEFORE = `
  INSERT INTO meeting_reminders ("meetingId", "kind", "startAt")
  SELECT m.id, $1, m."startAt" FROM meetings m
   WHERE m.status = $2 AND m."startAt" > $3 AND m."startAt" <= $4
  ON CONFLICT ("meetingId", "kind", "startAt") DO NOTHING
  RETURNING "meetingId"`;

/**
 * v1.26 (SPEC.md §6.5): meeting reminders to the meeting's officers (organizer, chair, members;
 * never guests) — a bell notification plus a push to their phones (NotificationsService adds
 * PUSH to every bell message), NO e-mail. The bell matters for officers without the app, on an
 * iPhone or who denied notifications. Every 5 minutes:
 * - DAY_BEFORE: the meeting starts in more than 1 hour and at most 24 hours, and was created at
 *   least 24 hours before its start (a short-notice meeting only gets its invitation and the
 *   hour reminder);
 * - HOUR_BEFORE: the meeting starts within the next hour.
 * Only SCHEDULED meetings. Off when SCHEDULER_ENABLED=false. Runs also when push is disabled
 * (then only the bell). Moving a meeting to a new time gives new reminders.
 */
@Injectable()
export class MeetingReminderService {
  private readonly logger = new Logger(MeetingReminderService.name);
  private readonly job = new ScheduledJob('Meeting reminders', this.logger);

  constructor(
    private readonly dataSource: DataSource,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService<EnvVars, true>,
  ) {}

  @Cron('*/5 * * * *', { name: 'meeting-reminders' })
  async tick(): Promise<void> {
    if (!this.config.get('SCHEDULER_ENABLED', { infer: true })) return;
    await this.job.run(async () => {
      const sent = await this.sendDue();
      if (sent > 0) this.logger.log(`Sent ${sent} meeting reminder(s)`);
    });
  }

  /** Claims and sends what is due now; returns the number of meetings reminded. */
  async sendDue(now = new Date()): Promise<number> {
    const t = now.getTime();
    const dayIds = await this.claim(
      CLAIM_DAY_BEFORE,
      ReminderKind.DAY_BEFORE,
      new Date(t + HOUR_MS),
      new Date(t + DAY_MS),
    );
    const hourIds = await this.claim(
      CLAIM_HOUR_BEFORE,
      ReminderKind.HOUR_BEFORE,
      now,
      new Date(t + HOUR_MS),
    );
    await this.remind(dayIds, ReminderKind.DAY_BEFORE);
    await this.remind(hourIds, ReminderKind.HOUR_BEFORE);
    await this.dataSource.query(
      `DELETE FROM meeting_reminders WHERE "startAt" < $1`,
      [new Date(t - KEEP_MS)],
    );
    return dayIds.length + hourIds.length;
  }

  private async claim(
    sql: string,
    kind: ReminderKind,
    from: Date,
    to: Date,
  ): Promise<string[]> {
    const result = await this.dataSource.query<
      [Array<{ meetingId: string }>, number] | Array<{ meetingId: string }>
    >(sql, [kind, MeetingStatus.SCHEDULED, from, to]);
    const rows = (Array.isArray(result[0]) ? result[0] : result) as Array<{
      meetingId: string;
    }>;
    return rows.map((r) => r.meetingId);
  }

  private async remind(ids: string[], kind: ReminderKind): Promise<void> {
    if (ids.length === 0) return;
    const meetings = await this.dataSource.getRepository(Meeting).find({
      select: { id: true, title: true, startAt: true, endAt: true, room: true },
      where: { id: In(ids) },
    });
    const people = await this.dataSource
      .getRepository(MeetingParticipant)
      .find({
        select: { meetingId: true, userId: true },
        where: { meetingId: In(ids) },
      });
    for (const m of meetings) {
      const userIds = people
        .filter((p) => p.meetingId === m.id)
        .map((p) => p.userId);
      const pushTitle = REMINDER_TITLES[kind];
      const body = pushSummary(m);
      await this.notifications.notify(
        userIds,
        {
          type: NotificationType.MEETING_REMINDER,
          title: `${pushTitle}: ${m.title}`,
          body,
          link: `/meetings/${m.id}`,
          push: { title: pushTitle, body, meetingId: m.id },
        },
        [ChannelName.IN_APP], // bell + push (added by notify), never e-mail
      );
    }
  }
}
