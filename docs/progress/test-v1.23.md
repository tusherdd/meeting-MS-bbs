# Testing v1.23 (storage limit + cleanup, soft-deleted files, incremental backups, lockfile check, Windows deploy)

Started 2026-12-01 on commit f81e2d1 (v1.23 finish). No real Anthropic API calls, no real mails (MAIL_DRY_RUN=true).

| Part | Status |
|---|---|
| 1 Frontend (typecheck, lint incl. check-lockfile, unit) | done |
| 2 Backend unit (typecheck, lint, unit) | done |
| 3 Backend e2e | done |
| 4 Real storage cleanup on a separate DB | done |
| 5 Backup script check (Linux script on the Mac, backup.ps1 review) | in progress |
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

## Part 4: Real storage cleanup on a separate database — done
- The app DB user has no CREATEDB right (and no Postgres admin password is available), so the separate, fresh
  database is a **throwaway PostgreSQL server**: `initdb` in a temp folder, own free port, TCP 127.0.0.1 only,
  database `bbs_storage_check_test`, plus temporary `UPLOAD_DIR` / `DECISION_UPLOAD_DIR`. Dev DB, shared test DB and
  dev / test upload folders untouched (the env loader refuses the dev DB port).
- New automated test: `npm run test:e2e:cleanup` → `backend/test/storage-cleanup/run.mjs` (start server, createdb,
  jest with its own config, then stop the server and delete everything, also on failure);
  `storage-cleanup.real-e2e.ts` (9 tests); not part of `npm run test:e2e` (needs `initdb` / `pg_ctl` on PATH).
- Seed through the real API (notice, attachment, minutes uploads → real files on disk), then row `size` / `createdAt`
  set to known values: 7 files, 1500 MiB, upload dates 2026-01-01 … 07, COMPLETED / CANCELLED / SCHEDULED meetings;
  limit 1 GB (the minimum), warning 80 %. The nightly job is started exactly as the scheduler does
  (`StorageService.nightly()`, SCHEDULER_ENABLED only for that call).
- Result (all checked): cleanup OFF → preview 0, run removes nothing; cleanup ON → preview 3 files / 600 MiB /
  900 MiB after; the run removed exactly #1 (notice), #3 (attachment), #4 (minutes) = the oldest of finished meetings,
  **skipped the older SCHEDULED attachment #2**, stopped at 900 MiB <= 1024 MiB; bytes gone from disk, rows kept with
  `deletedAt` + `deletedReason = STORAGE_LIMIT`; 3 × `STORAGE_FILE_REMOVED` (system actor, kind / size / uploadedAt /
  missingOnDisk false) + 1 × `STORAGE_CLEANUP_RUN` (count 3, bytesFreed = preview bytes); downloads 410
  `FILE_REMOVED_FOR_STORAGE` with the Bangla text, kept files 200 (real PDF bytes); minutes stay COMPLETE; warning bell
  to the 2 active admins only (not the inactive admin), once per Dhaka day (not again after the run, again the next
  day); second run below the limit does nothing; only scheduled files left → remaining finished files removed,
  scheduled kept, `STORAGE_OVER_LIMIT` once per admin over two runs.
- First run: 8 / 9 → 9 / 9. Fixed (TEST, own new spec): Postgres on macOS needs `LC_ALL`, temp path too long for a
  Unix socket (TCP only), binary download parser, and the 200-downloads use the real row size for that request
  (the app sends `Content-Length` from the row size; the seed's fake sizes cut the body). No app bug found.
- Throwaway server stopped and temp folders deleted (checked: no process, no folder). SPEC.md §6.14 test list updated.
- Next: part 5 (backup scripts).
