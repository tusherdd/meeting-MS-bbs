/** v1.26 (SPEC.md §6.5): push notification messages. English in message-catalog.ts. */
export const PUSH_MESSAGES = {
  tokenInvalid: 'ফোনের বিজ্ঞপ্তি টোকেন সঠিক নয়।',
  platformInvalid: 'প্ল্যাটফর্ম শুধু android হতে পারে।',
  appVersionInvalid: 'অ্যাপ সংস্করণ সর্বোচ্চ ৪০ অক্ষরের লেখা হতে হবে।',
  disabled: 'এই সার্ভারে পুশ বিজ্ঞপ্তি চালু নেই।',
  noDevice:
    'এই অ্যাকাউন্টে কোনো ফোন নিবন্ধিত নেই। অ্যাপ থেকে আবার লগইন করে চেষ্টা করুন।',
  testFailed:
    'পরীক্ষামূলক বিজ্ঞপ্তি পাঠানো যায়নি। কিছুক্ষণ পরে আবার চেষ্টা করুন।',
} as const;

/** Push texts (always Bangla, like bell notifications; not API messages). */
export const PUSH_TEXTS = {
  testTitle: 'পরীক্ষামূলক বিজ্ঞপ্তি',
  testBody: 'এই ফোনে সভার বিজ্ঞপ্তি ঠিকমতো আসছে।',
} as const;
