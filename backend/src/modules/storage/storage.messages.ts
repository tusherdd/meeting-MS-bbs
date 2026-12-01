import { toBanglaDigits } from '../../common/utils/digits';
import { BYTES_PER_GB } from './storage-rules';

/**
 * v1.23 part 1 (SPEC.md §6.14): bell + mail texts for the admins (always Bangla, like every
 * notification; system numbers in Bangla digits, §13.11).
 */

/** "12.35 GB" with Bangla digits. */
export function gbText(bytes: number): string {
  return `${toBanglaDigits((bytes / BYTES_PER_GB).toFixed(2))} GB`;
}

export const STORAGE_LINK = '/admin/settings';

export function storageWarningNotice(
  usedBytes: number,
  limit: number,
  percent: number,
) {
  return {
    title: 'ফাইল সংরক্ষণের জায়গা প্রায় পূর্ণ',
    body: `সভার ফাইলের জন্য ${gbText(usedBytes)} জায়গা ব্যবহৃত হয়েছে (সীমা ${gbText(limit)}, ${toBanglaDigits(percent)}%)। সেটিংস পাতায় সংরক্ষণের সীমা দেখুন।`,
    link: STORAGE_LINK,
  };
}

export function storageOverLimitNotice(usedBytes: number, limit: number) {
  return {
    title: 'ফাইল সংরক্ষণের সীমা ছাড়িয়ে গেছে',
    body: `স্বয়ংক্রিয় পরিষ্কারের পরও ${gbText(usedBytes)} জায়গা ব্যবহৃত (সীমা ${gbText(limit)})। বাকি ফাইলগুলো চলমান সভার, তাই মুছে ফেলা হয়নি। সীমা বাড়ান অথবা জায়গা খালি করুন।`,
    link: STORAGE_LINK,
  };
}
