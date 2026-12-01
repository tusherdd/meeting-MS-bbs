import {
  BYTES_PER_GB,
  limitBytes,
  mayNotifyToday,
  planCleanup,
  reachedWarning,
  usedPercent,
  type CleanupCandidate,
} from './storage-rules';

/** v1.23 part 1 (SPEC.md §6.14): which files the nightly cleanup removes. */

function file(
  id: string,
  uploadedAt: string,
  size: number,
  meetingStatus = 'COMPLETED',
): CleanupCandidate {
  return {
    id,
    kind: 'MINUTES',
    meetingId: `m-${id}`,
    meetingStatus,
    storedName: `${id}.pdf`,
    size,
    uploadedAt: new Date(uploadedAt),
  };
}

describe('planCleanup', () => {
  const files = [
    file('c', '2026-03-01T00:00:00Z', 30),
    file('a', '2026-01-01T00:00:00Z', 10),
    file('b', '2026-02-01T00:00:00Z', 20),
  ];

  it('removes the oldest uploaded files first', () => {
    const plan = planCleanup(files, 100, 85, true);
    expect(plan.selected.map((f) => f.id)).toEqual(['a', 'b']);
    expect(plan.bytesFreed).toBe(30);
    expect(plan.usedAfter).toBe(70);
    expect(plan.stillOverLimit).toBe(false);
  });

  it('stops as soon as the used space is at or below the limit', () => {
    // 100 - 10 = 90 = limit → stop after one file.
    expect(planCleanup(files, 100, 90, true).selected.map((f) => f.id)).toEqual(
      ['a'],
    );
  });

  it('does nothing when the used space is within the limit', () => {
    const plan = planCleanup(files, 90, 90, true);
    expect(plan.selected).toEqual([]);
    expect(plan.bytesFreed).toBe(0);
  });

  it('never removes files of SCHEDULED meetings', () => {
    const plan = planCleanup(
      [
        file('old-running', '2025-01-01T00:00:00Z', 50, 'SCHEDULED'),
        file('cancelled', '2026-01-01T00:00:00Z', 10, 'CANCELLED'),
        file('done', '2026-02-01T00:00:00Z', 10, 'COMPLETED'),
      ],
      100,
      50,
      true,
    );
    expect(plan.selected.map((f) => f.id)).toEqual(['cancelled', 'done']);
    expect(plan.usedAfter).toBe(80);
    expect(plan.stillOverLimit).toBe(true);
  });

  it('does nothing when the automatic cleanup is OFF', () => {
    const plan = planCleanup(files, 1000, 10, false);
    expect(plan.selected).toEqual([]);
    expect(plan.stillOverLimit).toBe(true);
  });

  it('orders files with the same upload time by id', () => {
    const plan = planCleanup(
      [
        file('y', '2026-01-01T00:00:00Z', 5),
        file('x', '2026-01-01T00:00:00Z', 5),
      ],
      20,
      10,
      true,
    );
    expect(plan.selected.map((f) => f.id)).toEqual(['x', 'y']);
  });
});

describe('warning helpers', () => {
  it('reaches the warning at the threshold percent', () => {
    expect(reachedWarning(79, 100, 80)).toBe(false);
    expect(reachedWarning(80, 100, 80)).toBe(true);
  });

  it('notifies at most once per day', () => {
    expect(mayNotifyToday(null, '2026-12-01')).toBe(true);
    expect(mayNotifyToday('2026-11-30', '2026-12-01')).toBe(true);
    expect(mayNotifyToday('2026-12-01', '2026-12-01')).toBe(false);
  });

  it('converts GB and percent', () => {
    expect(limitBytes(2)).toBe(2 * BYTES_PER_GB);
    expect(usedPercent(805, 1000)).toBe(80.5);
    expect(usedPercent(5, 0)).toBe(0);
  });
});
