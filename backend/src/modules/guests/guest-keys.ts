import { normalizeBangla } from '../../common/utils/bangla';

/**
 * v1.24 part 3 (SPEC.md §6.15): the normalized match keys of the guest directory. Pure.
 * normalizeBangla (the stored nukta forms, §13.13 — never NFC), zero-width joiners removed, lower
 * case, punctuation → space, spaces collapsed. "ড. ফারহানা  ইসলাম" = "ড ফারহানা ইসলাম".
 */
const PUNCTUATION = /(?:[.,:;()[\]{}"'`‘’“”\-–—।/\\|!?]|ঃ)+/gu;
const JOINERS = /[‌‍]/g;

export function guestTextKey(text: string | null | undefined): string {
  if (!text) return '';
  return normalizeBangla(text)
    .replace(JOINERS, '')
    .toLowerCase()
    .replace(PUNCTUATION, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Trimmed, inner whitespace collapsed, normalizeBangla; empty → null (optional guest fields). */
export function cleanGuestField(
  value: string | null | undefined,
): string | null {
  if (typeof value !== 'string') return null;
  const v = normalizeBangla(value.trim().replace(/\s+/gu, ' '));
  return v === '' ? null : v;
}

/** Lower-cased, trimmed email; empty → null. */
export function cleanGuestEmail(
  value: string | null | undefined,
): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  return v === '' ? null : v;
}
