# Testing v1.22 (year tab, no hours card, guest from likely matches, PDF/JPG/PNG max 5 MB) — stages A (parts 1–3) and B (parts 4–5)

Started 2026-11-29 on commit 657953c (v1.22 part 1). No real Anthropic API calls: the AI tests use mocks.

| Part | Status |
|---|---|
| 1 Frontend (typecheck, lint, unit) | done |
| 2 Backend unit (typecheck, lint, unit) | next |
| 3 Backend e2e | open |
| 4 Builds + Playwright Chromium | open |
| 5 Playwright WebKit + release | open |

## Part 1: Frontend — done
- `npm run typecheck`: pass
- `npm run lint`: pass (0 problems)
- `npm run test` (vitest): 20 files, 158 / 158 passed (incl. the new `year-range.test.ts`, `notice-fill.test.ts` 14 tests,
  `attachments.test.ts`).
- Fixed: nothing needed.
