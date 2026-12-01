# Testing v1.23 (storage limit + cleanup, soft-deleted files, incremental backups, lockfile check, Windows deploy)

Started 2026-12-01 on commit f81e2d1 (v1.23 finish). No real Anthropic API calls, no real mails (MAIL_DRY_RUN=true).

| Part | Status |
|---|---|
| 1 Frontend (typecheck, lint incl. check-lockfile, unit) | done |
| 2 Backend unit (typecheck, lint, unit) | in progress |
| 3 Backend e2e | todo |
| 4 Real storage cleanup on a separate DB | todo |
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
