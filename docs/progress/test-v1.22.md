# Testing v1.22 (year tab, no hours card, guest from likely matches, PDF/JPG/PNG max 5 MB) — stages A (parts 1–3) and B (parts 4–5)

Started 2026-11-29 on commit 657953c (v1.22 part 1). No real Anthropic API calls: the AI tests use mocks.

| Part | Status |
|---|---|
| 1 Frontend (typecheck, lint, unit) | done |
| 2 Backend unit (typecheck, lint, unit) | done |
| 3 Backend e2e | done |
| 4 Builds + Playwright Chromium | done |
| 5 Playwright WebKit + release | done |

## Part 1: Frontend — done
- `npm run typecheck`: pass
- `npm run lint`: pass (0 problems)
- `npm run test` (vitest): 20 files, 158 / 158 passed (incl. the new `year-range.test.ts`, `notice-fill.test.ts` 14 tests,
  `attachments.test.ts`).
- Fixed: nothing needed.

## Part 2: Backend unit — done
- `npm run typecheck`: pass
- `npm run lint`: pass (no auto-fixes)
- `npm run test` (jest): 76 suites, 732 / 732 passed (v1.21 end: 733; the DOCX / macro tests were removed with
  `docx.ts` in v1.22 part 1, `decision-file.spec.ts` now refuses every DOCX / ZIP).
- Fixed: nothing needed.

## Part 3: Backend e2e — done
- Test DB: `test/global-setup.ts` migrates and empties the `_test` DB before every run (v1.22 has no migration).
- v1.22 coverage already in the suite: notice, attachments, minutes and notice-extract refuse DOCX / DOCM (400) and
  files over 5 MB (413); old DOCX notices / attachments / minutes stay downloadable as attachments.
- `npm run test:e2e` (in band): before 277 / 279 (2 failed, `notice-extract.e2e-spec.ts` settings tests:
  `aiAvailable` true, PATCH AI 200 instead of 400) → after 279 / 279, 19 suites.
- Fixed (TEST): `backend/.env` now has an `ANTHROPIC_API_KEY` (set by the owner after v1.21). The spec emptied the key
  in `beforeAll`, but `ConfigModule.forRoot()` validates and caches the env when `AppModule` is imported, so the
  real key stayed active. `test/e2e-env.ts` now empties `ANTHROPIC_API_KEY` for every e2e file before the import.
  The app is correct (AI is available when a key is set). Checked: no extraction ran while AI was on in the failed
  run (the settings tests come last and switch back to OCR), so no real Anthropic call happened.
- Note for part 4: the built backend reads the real `.env`; the Playwright run must not use the AI method.

## Part 4: Builds + Playwright Chromium — done
- `npm run build` backend (tsc) and frontend (Next.js standalone): pass. Dev DB: no migrations pending.
- Started: built backend `node dist/main` (MAIL_DRY_RUN=true, E2E_TEST_HOOKS=true, `ANTHROPIC_API_KEY` empty as a
  second guard; the Playwright notice-extract calls are mocked in the browser anyway) + standalone frontend on :3000.
  Dev setting `noticeExtractionMethod` = OCR.
- Blocked: the Playwright global setup's admin login got 401. The audit log shows a `PASSWORD_CHANGE` by the
  `E2E_ADMIN_EMAIL` account on 2026-11-29 09:53 (before this test run), so `E2E_ADMIN_PASSWORD` in
  `frontend/.env.e2e` is out of date. The owner must update it (the password is never written here or in chat).
  The account is active and not locked (1 failed login, resets on the next success).
- Both servers were stopped while waiting. The owner updated `frontend/.env.e2e` (10:37); servers started again.
- Chromium, `--workers=1`, two groups: group A (a11y … reports, 17 specs) 53 passed; group B (v110 … webkit-font,
  14 specs) 22 passed / 1 skipped → **75 passed / 1 skipped** (`webkit-font.spec.ts`, WebKit-only by design) on the
  first run after the unblock. v1.22 is covered: `dashboard.spec.ts` (year tab, filter with it, "আরও দেখুন" paging,
  no "মোট ঘণ্টা"), `v121-notice-fill.spec.ts` (guest from a likely match, participant + chair), `v113.spec.ts`
  (DOCX and over 5 MB refused in the form).
- Fixed: nothing needed (the blocker was a stale local credential, not app or test code).

## Part 5: Playwright WebKit + release — done
- WebKit, `--workers=1`, same servers, two groups: group A 52 passed / 1 skipped, group B 22 passed / 1 skipped
  → **74 passed / 2 skipped** on the first run (by design: `fonts.spec.ts` is Chromium-only, WebKit has its own
  Bangla font; the engine-independent `webkit-font.spec.ts` test runs once, on Chromium). Fixed: nothing needed.
- Final re-run after all fixes: backend unit 732 / 732, frontend unit 158 / 158. No Playwright spec was touched by a
  fix (the only fix was the backend e2e env, re-checked in part 3: 279 / 279), so none needed a re-run.
- Tagged `v1.22`. All servers and browsers stopped.

**Testing v1.22 complete.**
