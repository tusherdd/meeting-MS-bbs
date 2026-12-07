/**
 * v1.26 production guard for `npm run seed` (SPEC.md §11).
 *
 * Officers are matched by login email only: neither officers.csv nor the users table has a stable
 * officer / employee ID (source_sl is just the row number of the sheet). Since v1.26 part C an
 * officer can change their own login email, so re-running the seed on a live database could
 * re-create an officer under the old address. Therefore, in production the seed refuses to run
 * once any user exists, unless `--force` is given.
 */

export const SEED_FORCE_FLAG = '--force';

export interface SeedGuardInput {
  nodeEnv: string | undefined;
  existingUsers: number;
  argv: readonly string[];
}

export type SeedGuardResult =
  { run: true; warning: string | null } | { run: false; warning: string };

const WARNING_BN =
  'সতর্কতা: Production ডাটাবেসে ইতিমধ্যে ব্যবহারকারী আছে। কর্মকর্তারা এখন নিজের Login Email বদলাতে পারেন, আর Seed কর্মকর্তা চেনে শুধু Login Email দিয়ে — আবার চালালে পুরোনো ঠিকানায় একই কর্মকর্তার দ্বিতীয় অ্যাকাউন্ট তৈরি হতে পারে।';
const WARNING_EN =
  'WARNING: the production database already has users. Officers can now change their own login email and the seed matches officers by login email only, so running it again may create a second account for the same officer under the old address.';

export function checkSeedGuard(input: SeedGuardInput): SeedGuardResult {
  const production = input.nodeEnv === 'production';
  if (!production || input.existingUsers === 0) {
    return { run: true, warning: null };
  }
  const forced = input.argv.includes(SEED_FORCE_FLAG);
  const counts = `(${input.existingUsers} users / জন ব্যবহারকারী)`;
  if (forced) {
    return {
      run: true,
      warning: `${WARNING_BN}\n${WARNING_EN}\n${counts} — ${SEED_FORCE_FLAG} দেওয়া হয়েছে / given: continuing.`,
    };
  }
  return {
    run: false,
    warning:
      `${WARNING_BN}\nSeed চালানো হলো না। নিশ্চিত হলে আবার চালান: npm run seed -- ${SEED_FORCE_FLAG}\n` +
      `${WARNING_EN}\nThe seed did not run. If you are sure, run: npm run seed -- ${SEED_FORCE_FLAG}\n${counts}`,
  };
}
