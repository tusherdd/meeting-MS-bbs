# Testing v1.22 (year tab, no hours card, guest from likely matches, PDF/JPG/PNG max 5 MB) — stages A (parts 1–3) and B (parts 4–5)

Started 2026-11-29 on commit 657953c (v1.22 part 1). No real Anthropic API calls: the AI tests use mocks.

| Part | Status |
|---|---|
| 1 Frontend (typecheck, lint, unit) | done |
| 2 Backend unit (typecheck, lint, unit) | done |
| 3 Backend e2e | done |
| 4 Builds + Playwright Chromium | next |
| 5 Playwright WebKit + release | open |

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
