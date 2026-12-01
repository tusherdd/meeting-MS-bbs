/**
 * v1.23 part 1 (SPEC.md §6.14): storage limit for meeting files. Pure rules (unit-tested):
 * which files the nightly cleanup removes, and when the admins are warned.
 */

/** The three kinds of meeting files counted against the limit (profile photos are not). */
export const STORED_FILE_KINDS = ['NOTICE', 'ATTACHMENT', 'MINUTES'] as const;
export type StoredFileKind = (typeof STORED_FILE_KINDS)[number];

/** `deletedReason` written by the cleanup. */
export const DELETED_REASON_STORAGE_LIMIT = 'STORAGE_LIMIT';

/** 1 GB = 1024³ bytes. */
export const BYTES_PER_GB = 1024 ** 3;

/** Only files of finished meetings are removed — never of scheduled ("চলমান") ones. */
export const CLEANABLE_MEETING_STATUSES = ['COMPLETED', 'CANCELLED'] as const;

export interface CleanupCandidate {
  id: string;
  kind: StoredFileKind;
  meetingId: string;
  meetingStatus: string;
  storedName: string;
  size: number;
  /** Upload time (`createdAt` of the row). */
  uploadedAt: Date;
}

export interface CleanupPlan {
  selected: CleanupCandidate[];
  bytesFreed: number;
  usedAfter: number;
  /** Still above the limit after removing every cleanable file. */
  stillOverLimit: boolean;
}

export function limitBytes(limitGb: number): number {
  return limitGb * BYTES_PER_GB;
}

/** Oldest upload first; ties by id so the order is stable. */
function oldestFirst(a: CleanupCandidate, b: CleanupCandidate): number {
  const diff = a.uploadedAt.getTime() - b.uploadedAt.getTime();
  if (diff !== 0) return diff;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The files the cleanup removes: while `usedBytes` is above `limit`, the oldest uploaded file of a
 * COMPLETED or CANCELLED meeting, one after the other, until the used space is at or below the
 * limit. Files of SCHEDULED meetings are never chosen. Nothing when cleanup is off or the used
 * space is within the limit.
 */
export function planCleanup(
  candidates: readonly CleanupCandidate[],
  usedBytes: number,
  limit: number,
  cleanupEnabled: boolean,
): CleanupPlan {
  const selected: CleanupCandidate[] = [];
  let used = usedBytes;
  if (cleanupEnabled && used > limit) {
    const cleanable = candidates
      .filter((c) =>
        (CLEANABLE_MEETING_STATUSES as readonly string[]).includes(
          c.meetingStatus,
        ),
      )
      .sort(oldestFirst);
    for (const file of cleanable) {
      if (used <= limit) break;
      selected.push(file);
      used -= file.size;
    }
  }
  return {
    selected,
    bytesFreed: usedBytes - used,
    usedAfter: used,
    stillOverLimit: used > limit,
  };
}

/** Used space has reached the warning threshold (percent of the limit). */
export function reachedWarning(
  usedBytes: number,
  limit: number,
  warningPercent: number,
): boolean {
  return usedBytes * 100 >= limit * warningPercent;
}

/** At most once per day: false when the last notice was sent on `today` (Dhaka yyyy-MM-dd). */
export function mayNotifyToday(
  lastSentOn: string | null,
  today: string,
): boolean {
  return lastSentOn !== today;
}

/** Used space in percent of the limit, one decimal (may be above 100). */
export function usedPercent(usedBytes: number, limit: number): number {
  if (limit <= 0) return 0;
  return Math.round((usedBytes / limit) * 1000) / 10;
}
