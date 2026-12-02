export const WING_MESSAGES = {
  notFound: 'উইংটি পাওয়া যায়নি।',
  duplicateName: 'এই ইংরেজি নামে একটি উইং আগে থেকেই আছে।',
  inUse: (count: number) =>
    `এই উইংটি ${count} জন কর্মকর্তার সাথে যুক্ত, তাই মুছে ফেলা যাবে না। প্রয়োজনে উইংটি Inactive করুন।`,
  /** v1.24: an extra name already belongs to another wing. */
  aliasTaken: (name: string) =>
    `"${name}" নামটি আরেকটি উইংয়ের অন্য নাম হিসেবে আছে।`,
  aliasDuplicate: 'একই অন্য নাম দুবার দেওয়া হয়েছে।',
  inUseGeneric:
    'এই উইংটি কর্মকর্তাদের সাথে যুক্ত, তাই মুছে ফেলা যাবে না। প্রয়োজনে উইংটি Inactive করুন।',
} as const;
