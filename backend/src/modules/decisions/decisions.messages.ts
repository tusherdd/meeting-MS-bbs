/**
 * Meeting minutes "সভা কার্যবিবরণী" messages (v1.11 as "decisions", renamed in v1.13; SPEC.md §6.9).
 * English in message-catalog.ts.
 */
export const DECISION_MESSAGES = {
  forbidden:
    'শুধু সভার সংশ্লিষ্ট কর্মকর্তা অথবা প্রশাসক সভা কার্যবিবরণী দেখতে পারেন।',
  uploadForbidden:
    'শুধু সভার আয়োজক, সভাপতি ও সদস্য সভা কার্যবিবরণী Upload করতে পারেন।',
  notStarted: 'সভা শুরু হওয়ার আগে কার্যবিবরণী Upload করা যাবে না।',
  cancelled: 'বাতিল সভার কার্যবিবরণী Upload করা যাবে না।',
  fileMissing: 'অন্তত একটি ফাইল নির্বাচন করুন (ফিল্ডের নাম: files)।',
  /**
   * v1.22: the type and size messages of EVERY meeting file upload (minutes, notice, other
   * attachments, notice extraction): only PDF, JPG or PNG, at most 5 MB.
   */
  badType: 'শুধু PDF, JPG বা PNG ফাইল দেওয়া যাবে।',
  unreadable: (name: string) =>
    `"${name}" ফাইলটি পড়া যায়নি: ফাইলটি নষ্ট অথবা আসল PDF বা ছবি নয়।`,
  tooLarge: 'ফাইল সর্বোচ্চ ৫ MB হতে পারে।',
  tooMany: 'একটি সভায় সর্বোচ্চ ১০টি কার্যবিবরণী ফাইল রাখা যায়।',
  /** v1.22.1: one file per upload request. */
  onePerRequest: 'একবারে একটি করে ফাইল পাঠান।',
  fileNotFound: 'কার্যবিবরণী ফাইলটি পাওয়া যায়নি।',
  deleteForbidden:
    'শুধু ফাইলটি যিনি Upload করেছেন, সভার আয়োজক অথবা সভাপতি এটি মুছতে পারেন।',
} as const;
