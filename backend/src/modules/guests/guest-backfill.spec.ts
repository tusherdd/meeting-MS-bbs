import {
  groupGuestsForBackfill,
  type BackfillGuestRow,
} from './guest-backfill';

/** v1.24 part 3: the backfill of migration GuestDirectory1795700000000. */
const row = (
  id: string,
  email: string | null,
  name: string,
  day: number,
  designation: string | null = 'উপসচিব',
): BackfillGuestRow => ({
  id,
  name,
  designation,
  email,
  organizerId: `org-${id}`,
  createdAt: new Date(Date.UTC(2026, 0, day)),
});

describe('groupGuestsForBackfill', () => {
  it('one entry per email (case-insensitive), linked to every row, latest details win', () => {
    const groups = groupGuestsForBackfill([
      row('1', 'a@x.org', 'পুরনো নাম', 1, 'সিনিয়র সহকারী সচিব'),
      row('2', 'b@x.org', 'বি', 2),
      row('3', 'A@X.org', 'নতুন নাম', 3, 'উপসচিব'),
    ]);
    expect(groups).toHaveLength(2);
    const a = groups.find((g) => g.email === 'a@x.org')!;
    expect(a).toMatchObject({
      name: 'নতুন নাম',
      designation: 'উপসচিব',
      useCount: 2,
      createdById: 'org-1', // the organizer of the first meeting
      rowIds: ['1', '3'],
    });
    expect(a.lastUsedAt.toISOString()).toBe('2026-01-03T00:00:00.000Z');
    expect(a.nameKey).toBe('নতুন নাম');
  });

  it('keeps a stored designation when a later row has none; no email → name key', () => {
    const groups = groupGuestsForBackfill([
      row('1', null, 'প্রতিনিধি', 1, 'উপসচিব'),
      row('2', null, ' প্রতিনিধি ', 2, null),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      designation: 'উপসচিব',
      email: null,
      useCount: 2,
    });
  });

  it('an empty name key (punctuation only) never merges rows', () => {
    const groups = groupGuestsForBackfill([
      row('1', null, '—', 1),
      row('2', null, '...', 2),
    ]);
    expect(groups.map((g) => g.rowIds)).toEqual([['1'], ['2']]);
  });
});
