import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import type { EnvVars } from '../../config/env.validation';
import { ChannelName } from '../notifications/channels/notification-channel';
import { NotificationType } from '../notifications/enums/notification-type.enum';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PushService } from '../push/push.service';
import { ReminderKind } from './entities/meeting-reminder.entity';
import {
  MeetingReminderService,
  REMINDER_TITLES,
} from './meeting-reminder.service';

const NOW = new Date('2026-12-07T04:00:00Z');
const HOUR = 60 * 60_000;

function setup(opts: { pushEnabled?: boolean; scheduler?: boolean } = {}) {
  // Claims answer by kind ($1): what THIS run inserted.
  const claimed: Record<string, string[]> = {
    [ReminderKind.DAY_BEFORE]: ['m-day'],
    [ReminderKind.HOUR_BEFORE]: ['m-hour'],
  };
  const query = jest.fn((sql: string, params: unknown[]) => {
    if (sql.includes('INSERT INTO meeting_reminders')) {
      return Promise.resolve(
        (claimed[params[0] as string] ?? []).map((meetingId) => ({
          meetingId,
        })),
      );
    }
    return Promise.resolve([[], 0]);
  });
  const meetings = {
    find: jest.fn().mockResolvedValue([
      {
        id: 'm-day',
        title: 'বাজেট সভা',
        startAt: new Date(NOW.getTime() + 24 * HOUR),
        endAt: new Date(NOW.getTime() + 25 * HOUR),
        room: 'কক্ষ ১০১',
      },
    ]),
  };
  const participants = {
    find: jest.fn().mockResolvedValue([
      { meetingId: 'm-day', userId: 'u1' },
      { meetingId: 'm-day', userId: 'u2' },
      { meetingId: 'm-other', userId: 'u9' },
    ]),
  };
  const dataSource = {
    query,
    getRepository: jest.fn((entity: { name: string }) =>
      entity.name === 'Meeting' ? meetings : participants,
    ),
  };
  const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
  const push = { enabled: opts.pushEnabled ?? true };
  const config = {
    get: () => opts.scheduler ?? true,
  } as unknown as ConfigService<EnvVars, true>;
  const service = new MeetingReminderService(
    dataSource as unknown as DataSource,
    notifications as unknown as NotificationsService,
    push as unknown as PushService,
    config,
  );
  return { service, query, notifications, meetings };
}

describe('MeetingReminderService (v1.26)', () => {
  it('claims with ON CONFLICT DO NOTHING and the right windows', async () => {
    const { service, query } = setup();
    await service.sendDue(NOW);
    const claims = query.mock.calls.filter(([sql]) =>
      sql.includes('INSERT INTO meeting_reminders'),
    );
    expect(claims).toHaveLength(2);
    for (const [sql] of claims) {
      expect(sql).toContain(
        'ON CONFLICT ("meetingId", "kind", "startAt") DO NOTHING',
      );
      expect(sql).toContain('RETURNING "meetingId"');
    }
    const [daySql, dayParams] = claims[0];
    expect(dayParams).toEqual([
      ReminderKind.DAY_BEFORE,
      'SCHEDULED',
      new Date(NOW.getTime() + HOUR),
      new Date(NOW.getTime() + 24 * HOUR),
    ]);
    // Short-notice meetings get no day-before reminder.
    expect(daySql).toContain(
      `m."createdAt" <= m."startAt" - interval '24 hours'`,
    );
    expect(claims[1][1]).toEqual([
      ReminderKind.HOUR_BEFORE,
      'SCHEDULED',
      NOW,
      new Date(NOW.getTime() + HOUR),
    ]);
  });

  it("sends PUSH only to the meeting's officers, with title, time and venue", async () => {
    const { service, notifications } = setup();
    await service.sendDue(NOW);
    const call = notifications.notify.mock.calls.find(([ids]) =>
      (ids as string[]).includes('u1'),
    ) as [
      string[],
      {
        type: string;
        push: { title: string; body: string; meetingId: string };
      },
      string[],
    ];
    expect(call[0]).toEqual(['u1', 'u2']);
    expect(call[1].type).toBe(NotificationType.MEETING_REMINDER);
    expect(call[1].push.title).toBe(REMINDER_TITLES[ReminderKind.DAY_BEFORE]);
    expect(call[1].push.body).toContain('বাজেট সভা');
    expect(call[1].push.body).toContain('কক্ষ ১০১');
    expect(call[1].push.meetingId).toBe('m-day');
    expect(call[2]).toEqual([ChannelName.PUSH]); // no bell, no e-mail
  });

  it('nothing claimed (already sent before a restart) → nothing sent', async () => {
    const { service, query, notifications, meetings } = setup();
    query.mockImplementation(() => Promise.resolve([]));
    expect(await service.sendDue(NOW)).toBe(0);
    expect(meetings.find).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('tick does nothing while push is disabled or the scheduler is off', async () => {
    for (const opts of [{ pushEnabled: false }, { scheduler: false }]) {
      const { service, query } = setup(opts);
      await service.tick();
      expect(query).not.toHaveBeenCalled();
    }
  });
});
