export const PROFILE_MESSAGES = {
  photoMissing: 'একটি ছবি ফাইল নির্বাচন করুন (ফিল্ডের নাম: file)।',
  photoBadType: 'শুধু JPEG, PNG অথবা WebP ছবি Upload করা যাবে।',
  photoUnreadable: 'ছবিটি পড়া যায়নি। ফাইলটি নষ্ট অথবা আসল ছবি নয়।',
  photoTooLarge: (mb: number) => `ছবির আকার সর্বোচ্চ ${mb} MB হতে পারে।`,
  photoTooManyFiles: 'একবারে শুধু একটি ছবি Upload করা যাবে।',
  photoRemoved: 'Profile ছবি মুছে ফেলা হয়েছে।',
  wingInactive: 'নির্বাচিত উইংটি Inactive অথবা পাওয়া যায়নি।',
  superAdminNoWing:
    'Super Admin একটি সিস্টেম অ্যাকাউন্ট; এতে উইং দেওয়া যাবে না।',
  fieldRequired: (field: string) => `${field} খালি রাখা যাবে না।`,
  sameNotificationEmail: 'এটিই আপনার বর্তমান Notification Email।',
  notificationEmailRequested:
    'নতুন ঠিকানায় একটি যাচাই Link পাঠানো হয়েছে। Link-এ ক্লিক না করা পর্যন্ত আগের ঠিকানাতেই Email যাবে।',
  notificationEmailVerified: 'Notification Email সফলভাবে পরিবর্তন করা হয়েছে।',
  // v1.26 part C: login email (self-service, verification link to the new address).
  sameLoginEmail: 'এটিই আপনার বর্তমান Login Email।',
  loginEmailTaken: 'এই Email ইতিমধ্যে অন্য একটি অ্যাকাউন্টে ব্যবহৃত হচ্ছে।',
  wrongCurrentPassword: 'বর্তমান Password সঠিক নয়।',
  loginEmailRequested:
    'নতুন ঠিকানায় একটি যাচাই Link পাঠানো হয়েছে। Link-এ ক্লিক না করা পর্যন্ত আগের Login Email-ই চলবে।',
  loginEmailResent: 'যাচাই Link আবার পাঠানো হয়েছে। আগের Link আর কাজ করবে না।',
  loginEmailCancelled: 'Login Email পরিবর্তনের অনুরোধ বাতিল করা হয়েছে।',
  noPendingLoginEmail: 'যাচাইয়ের অপেক্ষায় কোনো নতুন Login Email নেই।',
  loginEmailChanged:
    'Login Email পরিবর্তন করা হয়েছে। এখন থেকে নতুন Email দিয়ে Login করুন; Password আগেরটিই থাকবে।',
  invalidVerifyToken:
    'যাচাই Link-টি অবৈধ, ইতিমধ্যে ব্যবহৃত অথবা মেয়াদোত্তীর্ণ।',
} as const;
