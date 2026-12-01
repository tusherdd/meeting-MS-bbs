/**
 * App-wide settings (v1.21 part 2, SPEC.md §6.13). Pure: keys, allowed values and defaults.
 * v1.23 part 1 (SPEC.md §6.14): the storage limit settings and two internal "last sent" dates.
 */

export const NOTICE_EXTRACTION_METHODS = ['OCR', 'AI'] as const;
export type NoticeExtractionMethod = (typeof NOTICE_EXTRACTION_METHODS)[number];

export const SETTING_KEYS = {
  noticeExtractionMethod: 'noticeExtractionMethod',
  /** v1.23: storage limit for meeting files in GB (1 GB = 1024³ bytes). */
  storageLimitGb: 'storageLimitGb',
  /** v1.23: warn the admins when the used space reaches this percent of the limit. */
  storageWarningPercent: 'storageWarningPercent',
  /** v1.23: the nightly job removes old files above the limit ("true" | "false"). */
  storageCleanupEnabled: 'storageCleanupEnabled',
  /** v1.23 internal (not editable): Dhaka date (yyyy-MM-dd) of the last storage warning. */
  storageWarningSentOn: 'storageWarningSentOn',
  /** v1.23 internal (not editable): Dhaka date of the last "still over the limit" notice. */
  storageOverLimitSentOn: 'storageOverLimitSentOn',
} as const;

export const STORAGE_LIMIT_GB_MIN = 1;
export const STORAGE_LIMIT_GB_MAX = 10000;
export const STORAGE_WARNING_PERCENT_MIN = 1;
export const STORAGE_WARNING_PERCENT_MAX = 100;

export const SETTING_DEFAULTS = {
  noticeExtractionMethod: 'OCR' as NoticeExtractionMethod,
  storageLimitGb: 100,
  storageWarningPercent: 80,
  storageCleanupEnabled: true,
};

export function isNoticeExtractionMethod(
  value: unknown,
): value is NoticeExtractionMethod {
  return (
    typeof value === 'string' &&
    (NOTICE_EXTRACTION_METHODS as readonly string[]).includes(value)
  );
}

/** A stored whole number inside [min, max], else `fallback` (a bad row never breaks the app). */
export function parseIntSetting(
  value: string | null | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value == null || !/^\d{1,6}$/.test(value)) return fallback;
  const n = Number(value);
  return n >= min && n <= max ? n : fallback;
}

/** A stored "true" / "false", else `fallback`. */
export function parseBoolSetting(
  value: string | null | undefined,
  fallback: boolean,
): boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return fallback;
}
