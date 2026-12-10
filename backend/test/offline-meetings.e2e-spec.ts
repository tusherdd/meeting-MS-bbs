/**
 * Release v1.27 part C e2e (SPEC.md §15) on the TEST database: GET /me/offline-meetings — only my own
 * meetings, 7 days back to 30 days ahead (Asia/Dhaka), cancelled ones only from today on, compact
 * fields without phone / email, login required, no cache.
 * Own users and designation (domain e2e-v127.test); meetings are inserted directly (past ones cannot
 * be created through the API), so it never touches the other e2e files.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { hashPassword } from '../src/common/utils/password';
import { Designation } from '../src/modules/designations/entities/designation.entity';
import { MeetingGuest } from '../src/modules/meetings/entities/meeting-guest.entity';
import { MeetingParticipant } from '../src/modules/meetings/entities/meeting-participant.entity';
import { Meeting } from '../src/modules/meetings/entities/meeting.entity';
import { MeetingStatus } from '../src/modules/meetings/enums/meeting-status.enum';
import { ParticipantRole } from '../src/modules/meetings/enums/participant-role.enum';
import type { OfflineMeetingsResponseDto } from '../src/modules/meetings/offline/offline-meetings.dto';
import { User } from '../src/modules/users/entities/user.entity';
import { UserRole } from '../src/modules/users/enums/user-role.enum';

const API = '/api/v1';
const PASSWORD = 'E2ePass1234';
const ZONE = 'Asia/Dhaka';
const DOMAIN = 'e2e-v127.test';

type Who = 'org' | 'member' | 'other';

function at(dayOffset: number, hhmm: string): Date {
  const [h, m] = hhmm.split(':').map(Number);
  return DateTime.now()
    .setZone(ZONE)
    .startOf('day')
    .plus({ days: dayOffset })
    .set({ hour: h, minute: m })
    .toJSDate();
}

describe('v1.27: GET /me/offline-meetings (e2e)', () => {
  let app: INestApplication<App>;
  let ds: DataSource;
  const ids = {} as Record<Who, string>;
  const tokens = {} as Record<Who, string>;
  const meetingIds: string[] = [];
  const titles = {} as Record<string, string>;

  const http = () => request(app.getHttpServer());
  const get = (who: Who) =>
    http()
      .get(`${API}/me/offline-meetings`)
      .set({ Authorization: `Bearer ${tokens[who]}` });

  async function insertMeeting(
    key: string,
    dayOffset: number,
    opts: { status?: MeetingStatus; members?: Who[]; organizer?: Who } = {},
  ): Promise<void> {
    const organizer = opts.organizer ?? 'org';
    const title = `অফলাইন ${key} (v1.27)`;
    titles[key] = title;
    const id = (
      await ds.getRepository(Meeting).insert({
        title,
        agenda: 'ক) অগ্রগতি পর্যালোচনা',
        startAt: at(dayOffset, '10:00'),
        endAt: at(dayOffset, '10:45'),
        room: 'সভাকক্ষ',
        organizerId: ids[organizer],
        priority: 6,
        status: opts.status ?? MeetingStatus.SCHEDULED,
        cancelledAt:
          opts.status === MeetingStatus.CANCELLED ? new Date() : null,
      })
    ).identifiers[0].id as string;
    meetingIds.push(id);
    await ds.getRepository(MeetingParticipant).insert([
      {
        meetingId: id,
        userId: ids[organizer],
        role: ParticipantRole.ORGANIZER,
      },
      ...(opts.members ?? []).map((m) => ({
        meetingId: id,
        userId: ids[m],
        role: ParticipantRole.MEMBER,
      })),
    ]);
    await ds.getRepository(MeetingGuest).insert({
      meetingId: id,
      name: 'অতিথি কর্মকর্তা (v1.27)',
      designation: 'যুগ্মসচিব',
      email: `guest@${DOMAIN}`,
      isChair: false,
    });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    ds = app.get(DataSource);
    expect(ds.options.database).toMatch(/_test$/);

    const designationId = (
      await ds.getRepository(Designation).insert({
        nameBn: 'উপপরিচালক (v1.27)',
        nameEn: 'V127 Deputy Director',
        priority: 6,
      })
    ).identifiers[0].id as string;
    const passwordHash = await hashPassword(PASSWORD);
    for (const who of ['org', 'member', 'other'] as Who[]) {
      ids[who] = (
        await ds.getRepository(User).insert({
          loginEmail: `${who}@${DOMAIN}`,
          notificationEmail: `${who}@${DOMAIN}`,
          passwordHash,
          nameBn: `অফলাইন ${who}`,
          nameEn: `V127 ${who}`,
          mobile: '01799999999',
          designationId,
          role: UserRole.OFFICER,
          mustChangePassword: false,
        })
      ).identifiers[0].id as string;
      const res = await http()
        .post(`${API}/auth/login`)
        .send({ loginEmail: `${who}@${DOMAIN}`, password: PASSWORD });
      tokens[who] = (res.body as { accessToken: string }).accessToken;
    }

    await insertMeeting('past6', -6, { members: ['member'] });
    await insertMeeting('past9', -9, { members: ['member'] }); // too old
    await insertMeeting('today', 0, { members: ['member'] });
    await insertMeeting('ahead30', 30, { members: ['member'] });
    await insertMeeting('ahead31', 31, { members: ['member'] }); // too far
    await insertMeeting('cancelledPast', -2, {
      members: ['member'],
      status: MeetingStatus.CANCELLED,
    });
    await insertMeeting('cancelledAhead', 3, {
      members: ['member'],
      status: MeetingStatus.CANCELLED,
    });
    await insertMeeting('notMine', 1, { organizer: 'other' });
  });

  afterAll(async () => {
    if (meetingIds.length) {
      await ds
        .getRepository(MeetingGuest)
        .delete({ meetingId: In(meetingIds) });
      await ds
        .getRepository(MeetingParticipant)
        .delete({ meetingId: In(meetingIds) });
      await ds.getRepository(Meeting).delete({ id: In(meetingIds) });
    }
    await app.close();
  });

  it('login required', async () => {
    await http().get(`${API}/me/offline-meetings`).expect(401);
  });

  it('a member gets their own meetings in the window, upcoming cancelled included, never cached', async () => {
    const res = await get('member').expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = res.body as OfflineMeetingsResponseDto;
    expect(body.userId).toBe(ids.member);
    expect(body.truncated).toBe(false);
    const got = body.meetings.map((m) => m.title);
    expect(got).toEqual([
      titles.past6,
      titles.today,
      titles.cancelledAhead,
      titles.ahead30,
    ]);
    expect(got).not.toContain(titles.past9);
    expect(got).not.toContain(titles.ahead31);
    expect(got).not.toContain(titles.cancelledPast);
    expect(got).not.toContain(titles.notMine);
    expect(body.from).toBe(
      DateTime.now().setZone(ZONE).minus({ days: 7 }).toFormat('yyyy-MM-dd'),
    );
    expect(body.to).toBe(
      DateTime.now().setZone(ZONE).plus({ days: 30 }).toFormat('yyyy-MM-dd'),
    );
  });

  it('compact fields: Dhaka date and times, people as name + designation only', async () => {
    const body = (await get('member').expect(200))
      .body as OfflineMeetingsResponseDto;
    const today = body.meetings.find((m) => m.title === titles.today)!;
    expect(today).toMatchObject({
      date: DateTime.now().setZone(ZONE).toFormat('yyyy-MM-dd'),
      startTime: '10:00',
      endTime: '10:45',
      venue: 'সভাকক্ষ',
      status: 'SCHEDULED',
      chair: null,
      organizer: { name: 'অফলাইন org', designation: 'উপপরিচালক (v1.27)' },
      members: [
        { name: 'অফলাইন member', designation: 'উপপরিচালক (v1.27)' },
        { name: 'অতিথি কর্মকর্তা (v1.27)', designation: 'যুগ্মসচিব' },
      ],
      agenda: 'ক) অগ্রগতি পর্যালোচনা',
    });
    const json = JSON.stringify(body);
    expect(json).not.toContain('01799999999');
    expect(json).not.toContain(`@${DOMAIN}`);
    expect(json).not.toContain('V127 '); // no English names either
    for (const who of ['org', 'other'] as Who[])
      expect(json).not.toContain(ids[who]);
  });

  it('the organizer sees the same meetings; another user only their own', async () => {
    const org = (await get('org').expect(200))
      .body as OfflineMeetingsResponseDto;
    expect(org.meetings).toHaveLength(4);
    const other = (await get('other').expect(200))
      .body as OfflineMeetingsResponseDto;
    expect(other.userId).toBe(ids.other);
    expect(other.meetings.map((m) => m.title)).toEqual([titles.notMine]);
  });
});
