import { DECISION_MESSAGES } from '../decisions/decisions.messages';

/** v1.13 (SPEC.md §6.8): uploaded meeting notice messages. English in message-catalog.ts. */
export const NOTICE_MESSAGES = {
  forbidden:
    'শুধু সভার সংশ্লিষ্ট কর্মকর্তা অথবা প্রশাসক এই সভার নোটিশ দেখতে পারেন।',
  changeForbidden:
    'শুধু সভার আয়োজক সভার নোটিশ Upload, পরিবর্তন বা মুছে ফেলতে পারেন।',
  cancelled: 'বাতিল সভার নোটিশ Upload, পরিবর্তন বা মুছে ফেলা যাবে না।',
  fileMissing: 'একটি ফাইল নির্বাচন করুন (ফিল্ডের নাম: file)।',
  /** v1.22: the one size message of every meeting file upload (catalog DECISION_FILE_TOO_LARGE). */
  tooLarge: DECISION_MESSAGES.tooLarge,
  notFound: 'এই সভার কোনো নোটিশ ফাইল নেই।',
} as const;
