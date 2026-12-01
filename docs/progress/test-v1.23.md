# Testing v1.23 (storage limit + cleanup, soft-deleted files, incremental backups, lockfile check, Windows deploy)

Started 2026-12-01 on commit f81e2d1 (v1.23 finish). No real Anthropic API calls, no real mails (MAIL_DRY_RUN=true).

| Part | Status |
|---|---|
| 1 Frontend (typecheck, lint incl. check-lockfile, unit) | done |
| 2 Backend unit (typecheck, lint, unit) | done |
| 3 Backend e2e | done |
| 4 Real storage cleanup on a separate DB | in progress |
| 5 Backup script check (Linux script on the Mac, backup.ps1 review) | todo |
| 6 Builds + Playwright Chromium | todo |
| 7 Playwright WebKit + release | todo |

## Part 1: Frontend — done
- `npm run typecheck`: pass
- `npm run lint`: pass — `check-lockfile: OK (package-lock.json)`, eslint 0 problems
- `npm run test` (vitest): 21 files, 164 / 164 passed on the first run (v1.22: 158; new `storage.test.ts`,
  `row-actions.test.ts` cases for removed files).
- Fixed: nothing needed.
- Next: part 2 (backend unit).

## Part 2: Backend unit — done
- `npm run typecheck`: pass
- `npm run lint`: pass — `check-lockfile: OK (package-lock.json)`, eslint no auto-fixes
- `npm run test` (jest): 83 suites, 791 / 791 passed on the first run (v1.22: 76 / 732; new storage-rules,
  storage.service, decision-storage path safety, decision-viewable, notice-mime, settings specs).
- Fixed: nothing needed.
- Next: part 3 (backend e2e).

## Part 3: Backend e2e — done
- Test DB: `test/global-setup.ts` migrates and empties the `_test` DB before every run; latest migration there (and in
  the dev DB) is `FileSoftDelete1795600000000`.
- `npm run test:e2e` (in band): before 295 / 297 (2 failed) → after 297 / 297, 20 suites (new `storage.e2e-spec.ts`).
- Fixed (TEST) `notice-extract.e2e-spec.ts`: `GET /admin/settings` expected only `{ noticeExtractionMethod,
  aiAvailable }`; SPEC.md §6.13 (v1.23) returns the three storage settings too → expectation updated (defaults 100 /
  80 / true).
- Fixed (TEST) `reports-admin.e2e-spec.ts`: the office report month PDF must contain "সহকর্মীর সভা". The PDF holds
  only page 1 of the list (SPEC.md §6.10 / §13.21, correct); today is 1 December, so the whole month now also holds
  the meetings of the other e2e files (33 rows) and this file's day-+20 meeting fell on page 2. The PDF request is
  now filtered to this file's organizer wing. Date-dependent test, not an app bug.
- Next: part 4 (real storage cleanup on a separate DB).
