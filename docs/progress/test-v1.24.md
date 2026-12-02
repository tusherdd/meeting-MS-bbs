# Testing v1.24 (request ID only for SUPER_ADMIN, notice-review buttons, guest directory, designation/wing matching, wing aliases)

Started 2026-12-02 on commit 1030fe8 (v1.24 part 4). No real Anthropic API calls, no real mails (MAIL_DRY_RUN=true).

| Part | Status |
|---|---|
| 1 Frontend (typecheck, lint incl. check-lockfile, unit) | done |
| 2 Backend unit (typecheck, lint, unit incl. notice-v124.spec) | done |
| 3 Backend e2e (migrated test DB) | done |
| 4 Real checks (request ID, guest backfill, real OCR notice flow) | open |
| 5 Builds + Playwright Chromium | open |
| 6 Playwright WebKit + release | open |

## Part 1: Frontend — done
- `npm run typecheck`: pass. `npm run lint`: pass (`check-lockfile: OK (package-lock.json)`, eslint 0 problems).
- `npm run test` (vitest): before 196 / 200 (4 failed) → after 200 / 200, 24 files.
- Fixed (CODE) `messages/bn.ts` + `en.ts` `meetings.guestsHint`: the v1.24 hint said "… ঐচ্ছিক" / "… are optional";
  SPEC.md §13.6a forbids these words in any hint (fields that are not required show nothing extra) → hint now only
  "নাম দিন (ব্যক্তির নাম অথবা বর্ণনা)। Email দিলে সভার সব তথ্য Email-এ পাবেন।" (+ English). 2 tests in
  `required-wording.test.ts`.
- Fixed (TEST) `required-fields.test.ts`: the guest row still expected designation + email required (pre-v1.24);
  SPEC.md §6.7 / §13.6 v1.24: only the name is needed, email optional but valid when given → expectations updated
  (also: empty designation / email now pass, invalid email still fails). 2 tests.
- Next: part 2 (backend unit).

## Part 2: Backend unit — done
- `npm run typecheck`: pass. `npm run lint`: pass (`check-lockfile: OK (package-lock.json)`, no auto-fixes).
- `npm run test` (jest): before 845 / 848 (3 failed) → after 849 / 849, 88 suites. `notice-v124.spec.ts` (saved OCR
  fixture `docs/samples/v1.24/notice-computer-wing.ocr.txt`): 22 / 22 on the first run.
- Fixed (TEST) `guest-matcher.spec.ts` (2 tests): the "two close names without a clear lead" line was
  "কামাল হোসেন" = exactly one stored name (1.00 + 0.10 designation vs "কামাল হোসাইন" 0.82 + 0.10 → lead 0.18 ≥ 0.08) →
  SPEC.md §6.12 rule makes it SURE, the code is right. Line changed to "কামাল হোসেইন" (0.91 vs both → no lead →
  maybe); new test keeps the exact-name case as sure.
- Fixed (TEST) `meetings.service.spec.ts`: the guest insert expectation lacked the v1.24 columns
  (`organization`, `guestContactId`, `emailFromDirectory`, SPEC.md §6.15) → added.
- Next: part 3 (backend e2e).

## Part 3: Backend e2e — done
- Test DB (`bbs_meeting_test`) migrated by `test/global-setup.ts`; latest migrations there (and in the dev DB):
  `WingAliases1795800000000`, `GuestDirectory1795700000000`, `FileSoftDelete1795600000000`.
- `npm run test:e2e` (in band): before 324 / 328 (4 failed) → after 328 / 328, 23 suites.
- Fixed (TEST) `notice-extract-v124.e2e-spec.ts` (3 tests, all failed in `beforeAll`): the seed helper's default key
  `u${i}` only advanced when the name was defaulted, so the second officer with a given name reused `u1` →
  `UQ_users_loginEmail`. Every seeded user now gets its own number.
- Fixed (TEST) `notice-extract.e2e-spec.ts` (v1.21): "করিম উদ্দিন" (the signatory) had to be absent from the whole
  response; v1.24 (SPEC.md §6.12) reports the signatory in `signatory` by design. Now: absent from `participants`,
  present as `signatory.name`.
- No app bug found.
- Next: part 4 (real checks).
