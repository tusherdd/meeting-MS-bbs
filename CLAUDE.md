# Working rules for this repository

This is the BBS Meeting Schedule System. **Read `SPEC.md` before every task** — it is the source of truth
for rules, data model, API list and security requirements. If a request conflicts with SPEC.md, say so and ask.

## How we work
- The owner is learning. We build in numbered steps (SPEC.md §12). Do **only** the step asked for.
- Before writing code, give a short plan (files you will create/change and why). Then implement.
- After finishing a step, explain in simple Bangla: what was built, how it works, which commands to run,
  and how to test it in Swagger. Keep explanations short and practical.
- Never invent requirements. If something is unclear, ask one clear question.
- Do not delete or rewrite working code from earlier steps unless the step requires it; explain any such change.

## Code conventions
- TypeScript strict. No `any` unless unavoidable (comment why).
- NestJS: thin controllers, logic in services, one DTO per input, `@ApiProperty` on every DTO field,
  Swagger decorators on every endpoint.
- Database changes only through TypeORM migrations. `synchronize` stays `false`.
- Names: files kebab-case, classes PascalCase, DB columns camelCase in entities.
- Code comments in English. User-facing messages (errors, mail, notifications) in Bangla.
- Time: store UTC `timestamptz`; compute day/week/month/year ranges in `Asia/Dhaka` via `common/utils/time`.

## Security (never skip)
Follow SPEC.md §9 in every step. Never commit `.env`, files under `backend/src/database/seeds/data/` or uploaded
files (`backend/uploads/`, `backend/storage/` = `DECISION_UPLOAD_DIR`, v1.11).
Never log passwords, tokens or full request bodies of auth routes.
Never print passwords, secrets, tokens or .env values in chat explanations or reports — refer to the variable name instead.
Default officer password (owner decision 2026-11-09): only in `DEFAULT_OFFICER_PASSWORD` (env) — never in code,
docs, logs, mails or test files; no forced change and no reminder for officers (SPEC.md §6.2).

## Commands (backend)
- `npm run start:dev` — run API with watch mode (http://localhost:4000, Swagger at /api/docs); SWC, no type check
- `npm run typecheck` / `npm run typecheck:watch` — TypeScript check once / in watch mode (run before committing)
- `npm run migration:generate -- src/database/migrations/<Name>` — create migration from entity changes
- `npm run migration:run` — apply migrations
- `npm run seed` — run seeds
- `npm run lint` / `npm run test` / `npm run test:e2e`

## Commands (frontend, in `frontend/`)
- `npm run dev` — Next.js on http://localhost:3000 (backend must run; `/api/v1/*` is proxied to `BACKEND_URL`)
- `npm run preview` — production build + standalone server on :3000 (~150 MB, no reload), for backend-only work
- `npm run lint` / `npm run typecheck` / `npm run build`
- `npm run gen:api` — regenerate `lib/api-schema.ts` from `docs/openapi.json` (after backend API changes)
- `npm run test:e2e` — Playwright (backend running with `MAIL_DRY_RUN=true`; admin login in `frontend/.env.e2e`)
- UI text only in `messages/en.ts` + `messages/bn.ts` (same keys, v1.6, SPEC.md §13.14); numbers/dates only through `lib/format.ts`; backend calls only through `lib/api.ts`.
- No icons in the UI, except two in the top header: the notification bell and the profile icon (owner decisions 2026-11-09 and 2026-11-14), and the three-dot "⋮" button of the meeting row menu (v1.10, owner decision 2026-11-17, SPEC.md §13.18: `aria-hidden` glyph inside the labelled button in `components/meetings/meeting-row-menu.tsx`), and the small lock in the locked wing select of the office report (v1.15, owner decision 2026-11-20, SPEC.md §13.21: `components/reports/lock-icon.tsx`, `aria-hidden`), and the aria-hidden "✓" / "▾" / "▴" glyphs inside the notice-fill review only (v1.24, owner decision 2026-12-02, SPEC.md §13.23, `data-v124-glyph`). Everything else stays text-only: short Bangla text labels, no other SVG/icon components/emoji icons, no other icon-only buttons. The two icons are inline SVGs in `components/layout/header-icons.tsx` (no icon library).
- The BBS logo (`public/brand/bbs-logo.png`, v1.8, SPEC.md §13.16) is allowed only on the login, forgot-password and reset-password pages (above the form) and small in the app header next to the app name — never in PDFs, mails or other pages.
- Colours only through the theme tokens in `app/globals.css` (v1.8): primary green `#016b4f`, red `#e8323f` only for danger/errors, text `#1f2937`, muted text never lighter than `#4b5563`; `tests/unit/contrast.test.ts` must stay green.
- Fonts (owner decisions 2026-11-14/15, SPEC.md §13.10): Bangla in NikoshBAN (self-hosted, `unicode-range` limited to Bangla), English in Times New Roman from the user's computer (never bundled); PDF reports embed NikoshBAN + Tinos from `backend/assets/fonts/`.
- Bangla nukta letters (SPEC.md §13.13): RRA/RHA precomposed (U+09DC/U+09DD), YYA as U+09AF U+09BC — use `normalizeBangla()`, never NFC-normalise Bangla text; helpers and tests build these letters from code points. `bangla-source.spec.ts` fails on any other form in the sources.
- Pages that are not built yet stay empty (no placeholder text).
