/// User-facing Bangla texts of the app shell (the website has its own texts).
/// The letter YYA is written as U+09AF U+09BC (SPEC.md §13.13), never U+09DF.
library;

class S {
  S._();

  static const String appName = 'BBS সভা';

  static const String offlineTitle = 'ইন্টারনেট সংযোগ নেই';
  static const String offlineBody =
      'সংযোগ ফিরে এলে পাতাটি নিজে থেকেই আবার খুলবে।';
  static const String retry = 'আবার চেষ্টা করুন';

  static const String certTitle = 'নিরাপদ সংযোগ যাচাই করা যায়নি';
  static const String certBody =
      'সার্ভারের সনদ মেলেনি। নিরাপত্তার জন্য সংযোগ বন্ধ রাখা হয়েছে।';

  static const String exitTitle = 'অ্যাপ বন্ধ করবেন?';
  static const String yes = 'হ্যাঁ';
  static const String no = 'না';

  static const String downloading = 'ডাউনলোড হচ্ছে…';
  static const String downloadDone = 'ডাউনলোড সম্পন্ন';
  static const String downloadFailed = 'ডাউনলোড করা যায়নি';
  static const String open = 'খুলুন';
  static const String noAppToOpen = 'ফাইলটি খোলার মতো অ্যাপ ফোনে নেই';

  // In-app file viewer (PDF / image).
  static const String download = 'ডাউনলোড';
  static const String share = 'শেয়ার';
  static const String shareFailed = 'শেয়ার করা যায়নি';
  static const String viewFailed = 'ফাইলটি দেখানো যায়নি';
  static const String loadingFile = 'ফাইল খোলা হচ্ছে…';

  static String updateTitle(String versionName) =>
      'নতুন সংস্করণ এসেছে ($versionName)';
  static const String updateNow = 'আপডেট করুন';
  static const String later = 'পরে';
  static const String updateDownloading = 'নতুন সংস্করণ ডাউনলোড হচ্ছে…';
  static const String updateFailed = 'নতুন সংস্করণ ডাউনলোড করা যায়নি';

  // v1.26: push notifications.
  static const String pushPermissionBody =
      'সভার আমন্ত্রণ ও পরিবর্তনের খবর ফোনে পেতে বিজ্ঞপ্তির অনুমতি দিন';
  static const String pushAllow = 'অনুমতি দিন';
  static const String pushChannelName = 'সভার বিজ্ঞপ্তি';
  static const String pushChannelDescription =
      'সভার আমন্ত্রণ, পরিবর্তন, বাতিল ও রিমাইন্ডার';

  // v1.27 part C: offline meeting view.
  static const String savedMeetings = 'সংরক্ষিত সভা দেখুন';
  static const String savedTitle = 'সংরক্ষিত সভা';
  static String offlineBanner(String syncedAt) => 'অফলাইন — শেষ হালনাগাদ: $syncedAt';
  static const String savedEmpty = 'সংরক্ষিত কোনো সভা নেই।';
  static const String earlierMeetings = 'আগের সভা';
  static const String stillOffline = 'এখনও ইন্টারনেট সংযোগ নেই';
  static const String dateTime = 'তারিখ ও সময়';
  static const String venue = 'স্থান';
  static const String chair = 'সভাপতি';
  static const String organizer = 'আয়োজক';
  static String members(String count) => 'সদস্য ($count জন)';
  static const String agenda = 'আলোচ্যসূচি';
  static const String notGiven = '—';
}
