# Testing v1.24 (request ID only for SUPER_ADMIN, notice-review buttons, guest directory, designation/wing matching, wing aliases)

Started 2026-12-02 on commit 1030fe8 (v1.24 part 4). No real Anthropic API calls, no real mails (MAIL_DRY_RUN=true).

| Part | Status |
|---|---|
| 1 Frontend (typecheck, lint incl. check-lockfile, unit) | done |
| 2 Backend unit (typecheck, lint, unit incl. notice-v124.spec) | open |
| 3 Backend e2e (migrated test DB) | open |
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
