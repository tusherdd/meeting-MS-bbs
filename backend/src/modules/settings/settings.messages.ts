/** v1.21 part 2 (SPEC.md §6.13): settings errors. English in message-catalog.ts. */
export const SETTINGS_MESSAGES = {
  methodInvalid: 'নোটিশ পড়ার পদ্ধতি OCR অথবা AI হতে হবে।',
  aiUnavailable: 'API key সেট করা নেই।',
  /** v1.23 part 1 (SPEC.md §6.14). */
  storageLimitInvalid:
    'সংরক্ষণের সীমা ১ থেকে ১০০০০ GB-এর মধ্যে একটি পূর্ণসংখ্যা হতে হবে।',
  storageWarningInvalid:
    'সতর্কতার সীমা ১ থেকে ১০০ শতাংশের মধ্যে একটি পূর্ণসংখ্যা হতে হবে।',
  storageCleanupInvalid:
    'স্বয়ংক্রিয় পরিষ্কার চালু অথবা বন্ধ (true / false) হতে হবে।',
  nothingToChange: 'অন্তত একটি সেটিং পাঠান।',
} as const;
