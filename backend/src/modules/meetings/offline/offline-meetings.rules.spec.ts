import type { Meeting } from '../entities/meeting.entity';
import { MeetingStatus } from '../enums/meeting-status.enum';
import { ParticipantRole } from '../enums/participant-role.enum';
import {
  OFFLINE_AGENDA_MAX,
  offlineWindow,
  shortAgenda,
  toOfflineMeeting,
} from './offline-meetings.rules';

/** v1.27 part C (SPEC.md §15): the offline copy's window and shape. */
describe('offline meetings rules', () => {
  it('window: 7 Dhaka days back to the end of the Dhaka day 30 days ahead', () => {
    // 2026-12-10 01:00 in Dhaka = 2026-12-09T19:00Z (still the 9th in UTC).
    const w = offlineWindow(new Date('2026-12-09T19:00:00Z'));
    expect(w.today.toISOString()).toBe('2026-12-09T18:00:00.000Z'); // 10 Dec 00:00 Dhaka
    expect(w.from.toISOString()).toBe('2026-12-02T18:00:00.000Z'); // 3 Dec 00:00 Dhaka
    expect(w.to.toISOString()).toBe('2027-01-09T18:00:00.000Z'); // 10 Jan 00:00 Dhaka (exclusive)
    expect([w.fromDate, w.toDate]).toEqual(['2026-12-03', '2027-01-09']);
  });

  it('agenda: trimmed, empty → null, long text cut with "…" on whole characters', () => {
    expect(shortAgenda(null)).toBeNull();
    expect(shortAgenda('   ')).toBeNull();
    expect(shortAgenda(' ক) বাজেট ')).toBe('ক) বাজেট');
    const long = 'আ'.repeat(OFFLINE_AGENDA_MAX + 50);
    const cut = shortAgenda(long)!;
    expect(Array.from(cut)).toHaveLength(OFFLINE_AGENDA_MAX);
    expect(cut.endsWith('…')).toBe(true);
  });

  const user = (
    id: string,
    nameBn: string,
    designation: string | null,
    priority = 5,
  ) => ({
    id,
    nameBn,
    nameEn: `en ${nameBn}`,
    mobile: '01700000000',
    officePhone: '02-000',
    loginEmail: `${id}@x.test`,
    notificationEmail: `${id}@x.test`,
    designation: designation ? { nameBn: designation, priority } : null,
  });

  const meeting = (over: Partial<Record<string, unknown>> = {}) =>
    ({
      id: 'm1',
      title: 'সমন্বয় সভা',
      agenda: 'ক) অগ্রগতি',
      startAt: new Date('2026-12-15T04:30:00Z'), // 10:30 Dhaka
      endAt: new Date('2026-12-15T05:15:00Z'),
      room: ' সম্মেলন কক্ষ ',
      status: MeetingStatus.SCHEDULED,
      organizerId: 'o',
      organizer: user('o', 'আয়োজক', 'উপপরিচালক'),
      chairId: 'c',
      chair: user('c', 'সভাপতি জন', 'পরিচালক', 2),
      participants: [
        {
          userId: 'o',
          role: ParticipantRole.ORGANIZER,
          user: user('o', 'আয়োজক', 'উপপরিচালক'),
        },
        {
          userId: 'c',
          role: ParticipantRole.CHAIR,
          user: user('c', 'সভাপতি জন', 'পরিচালক', 2),
        },
        {
          userId: 'b',
          role: ParticipantRole.MEMBER,
          user: user('b', 'খ সদস্য', 'পরিসংখ্যান কর্মকর্তা', 9),
        },
        {
          userId: 'a',
          role: ParticipantRole.MEMBER,
          user: user('a', 'ক সদস্য', 'উপপরিচালক', 6),
        },
      ],
      guests: [
        {
          name: 'অতিথি',
          designation: 'যুগ্মসচিব',
          email: 'g@x.test',
          phone: '017',
          isChair: false,
        },
      ],
      updatedAt: new Date('2026-12-01T00:00:00Z'),
      ...over,
    }) as unknown as Meeting;

  it('maps the meeting: Dhaka date/time, venue, chair, organizer, members by designation, then guests', () => {
    expect(toOfflineMeeting(meeting())).toEqual({
      id: 'm1',
      title: 'সমন্বয় সভা',
      date: '2026-12-15',
      startTime: '10:30',
      endTime: '11:15',
      venue: 'সম্মেলন কক্ষ',
      status: 'SCHEDULED',
      chair: { name: 'সভাপতি জন', designation: 'পরিচালক' },
      organizer: { name: 'আয়োজক', designation: 'উপপরিচালক' },
      members: [
        { name: 'ক সদস্য', designation: 'উপপরিচালক' },
        { name: 'খ সদস্য', designation: 'পরিসংখ্যান কর্মকর্তা' },
        { name: 'অতিথি', designation: 'যুগ্মসচিব' },
      ],
      agenda: 'ক) অগ্রগতি',
      updatedAt: new Date('2026-12-01T00:00:00Z'),
    });
  });

  it('never carries phone numbers, emails or user ids', () => {
    const json = JSON.stringify(toOfflineMeeting(meeting()));
    for (const secret of [
      '01700000000',
      '02-000',
      '@x.test',
      '"017"',
      'nameEn',
    ]) {
      expect(json).not.toContain(secret);
    }
    expect(json).not.toMatch(/"(id|userId)":"[abco]"/);
  });

  it('a guest chair; no chair; no venue', () => {
    const guestChair = toOfflineMeeting(
      meeting({
        chairId: null,
        chair: null,
        room: null,
        guests: [{ name: 'অতিথি সভাপতি', designation: null, isChair: true }],
      }),
    );
    expect(guestChair.chair).toEqual({
      name: 'অতিথি সভাপতি',
      designation: null,
    });
    expect(guestChair.members.map((p) => p.name)).not.toContain('অতিথি সভাপতি');
    expect(guestChair.venue).toBeNull();
    expect(
      toOfflineMeeting(meeting({ chairId: null, chair: null, guests: [] }))
        .chair,
    ).toBeNull();
  });
});
