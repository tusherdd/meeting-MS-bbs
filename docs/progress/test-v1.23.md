# Testing v1.23 (storage limit + cleanup, soft-deleted files, incremental backups, lockfile check, Windows deploy)

Started 2026-12-01 on commit f81e2d1 (v1.23 finish). No real Anthropic API calls, no real mails (MAIL_DRY_RUN=true).

| Part | Status |
|---|---|
| 1 Frontend (typecheck, lint incl. check-lockfile, unit) | done |
| 2 Backend unit (typecheck, lint, unit) | done |
| 3 Backend e2e | done |
| 4 Real storage cleanup on a separate DB | done |
| 5 Backup script check (Linux script on the Mac, backup.ps1 review) | done |
| 6 Builds + Playwright Chromium | done |
| 7 Playwright WebKit + release | done |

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

## Part 5: Backup scripts — done
### Linux script run on the Mac
- Setup (all temporary, removed afterwards): throwaway PostgreSQL server (`initdb`, port 55439) with a copy of the dev
  DB (`pg_dump` of the dev DB = read only, `pg_restore --no-owner`; 857 meetings); `DATA_ROOT` = temp copies of
  `backend/uploads` → `uploads`, `backend/storage` → `decisions` (101 files); temp `BACKUP_DIR`.
- The Mac has no GNU tools, so four small test shims (scratchpad only, not committed) map exactly the GNU forms the
  script uses: `runuser -u postgres --` (dropped; pg_dump uses the throwaway server), `find . -type f -printf '%P\n'`,
  `date -d '-N days'` (+ a fake "today" offset for the next-day run), `stat -c %s`. The script itself ran unchanged
  under /bin/bash 3.2 with the macOS rsync.
- Results (exit code | backup.log line):
  1. first run: 0 | `files copied 101, moved to _deleted 0, kept-deleted 0, purged 0`, dump 0.7 MB (19 table-data
     entries, `pg_restore -l` OK); mirror == source.
  2. second run, nothing changed: 0 | `copied 0`; after adding 2 new files: 0 | `copied 2`; an unchanged file kept
     its inode / mtime (not copied again).
  3. one source file deleted: 0 | `moved to _deleted 1, kept-deleted 1`; the file is at
     `files/_deleted/2026-12-01/decisions/notices/<meeting>/<file>.pdf`, gone from the mirror; mirror == source.
  4. same day with KEEP_DELETED_DAYS=0: 0 | `kept-deleted 1, purged 0` (today's folder is not older than today).
  5. next day with KEEP_DELETED_DAYS=0: 0 | `purged 1`, `_deleted/2026-12-01` removed, dump named 2026-12-02.
  6. source folder `decisions` missing: 1 | `ERROR  source folder missing: … (nothing moved)`; mirror unchanged.
  7. database missing: 1 | `ERROR  pg_dump failed`.
- Fixed (CODE, `bbs-meeting-backup.sh`): a failed pg_dump left `bbs_meeting-<date>.dump.tmp` behind; retention only
  removes `*.dump`, so one partial file per failed night would pile up. Now removed on failure (re-run: 0 left).
- Note: empty folders (e.g. `uploads/avatars`) are not kept in the mirror (line 82, by design: only files matter).

### backup.ps1 review (line by line against the Linux script)
Same: parameters / defaults, missing-source check before anything is moved (after the dump, like Linux), move to
`_deleted/<today>/<name>/<rel>` then copy new / changed only (robocopy `/E /XX` = rsync without `--delete`), counts
(one robocopy `/FP` line per copied file = rsync `>f` lines), purge rule (`date < today − KeepDeletedDays`, non-date
folders kept and counted), log line format, exit 1 on any error, case-insensitive path compare (right for NTFS).
Differences found:
1. FIXED (CODE): pg_dump wrote straight to the final `.dump` name → a failed dump left a broken file that looked like a
   good backup (and replaced a good dump of the same day on a re-run). Now `.tmp` + rename, `.tmp` removed on failure.
2. FIXED (CODE, security): Linux does `chmod 700 $BACKUP_DIR`; Windows left the default `C:\` inheritance (local Users
   can read the dumps). Now `icacls /inheritance:r` with SYSTEM + Administrators only (by SID, any Windows language).
   DEPLOY.md B-backups note added.
3. FIXED (CODE): retention deleted EVERY `*.zip` in BackupDir after 14 days; Linux and the header only mean the old
   `uploads-*.zip` → filter narrowed to `uploads-*.zip`.
4. Listed only: Windows does not remove empty folders in the mirror (Linux does, line 82) — harmless.
5. Listed only: dump retention is 14 days on Windows (`LastWriteTime < now − 14 d`) but effectively 15 on Linux
   (`find -mtime +14` = 15 full days) — harmless (one extra dump).
6. Listed only: the dump size is formatted with the server culture (`0,7` on a comma-decimal culture) — log text only.
- Not runnable here: PowerShell / robocopy / icacls (no Windows) — the three fixes need a check on the server
  (DEPLOY.md B: run the task once, `Get-Content backup.log -Tail 3`).
- Cleanup: throwaway server stopped, all temp folders deleted (checked).
- Next: part 6 (builds + Playwright Chromium).

## Part 6: Builds + Playwright Chromium — done
- `npm run build` backend (tsc) and frontend (Next.js standalone): pass. Dev DB: no migrations pending.
- Started: built backend `node dist/main` (MAIL_DRY_RUN=true, E2E_TEST_HOOKS=true, `ANTHROPIC_API_KEY` empty) +
  standalone frontend on :3000 (reused by the Playwright config). Rate limits reset by the global setup (test hook).
- The first run of all 17 group-A specs in one process was killed (exit 137, 8 GB Mac; VS Code also spawned ~600 `rg`
  processes after the build). Split into 5 groups of 5–8 specs, `--workers=1`:
  A1 21 passed, A2 19 passed, A3 13 passed, B1 8 passed, B2 16 passed / 1 skipped →
  **77 passed / 1 skipped** (`webkit-font.spec.ts`, WebKit-only by design). No failures.
- `e2e/v123-storage.spec.ts` minutes-page assumption checked against the real app: `components/decisions/decision-view.tsx`
  renders the file table (`FileList`) whenever the API returns files, with no "not started" condition, so the
  assumption holds. But the test's state could not happen for real (a removed minutes file on a meeting 59 days in
  the future; the cleanup only touches COMPLETED / CANCELLED meetings). Fixed (TEST): the meeting now starts one
  minute ago, a real minutes PDF is uploaded through the page (the real row shows "দেখুন"), the meeting is completed,
  then only `removed: true` is set on the REAL files (same ids / names); the page then shows the text, no View /
  Download, status Complete. Cleanup: the admin hard-deletes the meeting (a completed meeting cannot be cancelled).
  Passed. Dev settings restored (checked), no leftover test meeting.
- Next: part 7 (WebKit, re-runs, tag).

## Part 7: Playwright WebKit + release — done
- WebKit, `--workers=1`, same servers and the same 5 groups: A1 21 passed, A2 18 passed / 1 skipped, A3 13 passed,
  B1 8 passed, B2 16 passed / 1 skipped → **76 passed / 2 skipped** on the first run (by design: `fonts.spec.ts` is
  Chromium-only, the engine-independent `webkit-font.spec.ts` test runs once, on Chromium). Fixed: nothing needed.
- The only Playwright spec changed by a fix (`v123-storage.spec.ts`) passed in both browsers after the change.
- Final re-runs: backend unit 791 / 791, frontend unit 164 / 164, backend lint (incl. the new test folder) green.
  Backend e2e (297 / 297) and the real cleanup e2e (9 / 9) were already green after their fixes (parts 3 / 4).
- Both servers stopped; no browser or throwaway PostgreSQL left running.
- Tagged `v1.23`.

## Summary
- Code fixes: `deploy/linux/bbs-meeting-backup.sh` (partial dump `.tmp` left behind), `deploy/windows/backup.ps1`
  (dump via `.tmp`, backup folder only SYSTEM + Administrators, only `uploads-*.zip` purged).
- Test fixes: `notice-extract.e2e-spec.ts` (v1.23 settings shape), `reports-admin.e2e-spec.ts` (date-dependent page 1),
  `v123-storage.spec.ts` (realistic completed meeting).
- New: `npm run test:e2e:cleanup` (real cleanup on a throwaway database, 9 tests).
- No app bug found in the storage cleanup.

**Testing v1.23 complete.**
