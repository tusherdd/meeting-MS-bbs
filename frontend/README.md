# BBS Meeting Schedule — Frontend

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · React Query · react-hook-form + zod.
Rules and page list: [`../SPEC.md` §13](../SPEC.md). Backend: [`../backend/README.md`](../backend/README.md).

## 1. Setup

```bash
# the backend must run first (cd ../backend && npm run start:dev)
cd frontend
npm install
cp .env.example .env.local      # BACKEND_URL=http://localhost:4000
npm run dev                     # http://localhost:3000
```

Open <http://localhost:3000>. Without a session you land on `/login`.

## 2. Environment

| File                            | Committed    | Contents                                                                            |
| ------------------------------- | ------------ | ----------------------------------------------------------------------------------- |
| `.env.example` → `.env.local`   | example only | `BACKEND_URL` — where the NestJS API runs (read when `dev`/`build` starts)          |
| `.env.e2e.example` → `.env.e2e` | example only | `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD` — an admin account for the Playwright setup |

The frontend has **no secrets**. Nothing from `.env.local` reaches the browser (no `NEXT_PUBLIC_` variables).

## 3. Scripts

| Script                     | What it does                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| `dev`                      | development server on port 3000                                                            |
| `build` / `start`          | production build (`output: "standalone"`, see `../README.md` §4) / run it                  |
| `lint`                     | ESLint                                                                                     |
| `typecheck`                | route types + `tsc --noEmit`                                                               |
| `format`                   | Prettier                                                                                   |
| `gen:api`                  | regenerate `lib/api-schema.ts` from `../docs/openapi.json` (run after backend API changes) |
| `test:e2e` / `test:e2e:ui` | Playwright tests (see §5)                                                                  |

## 4. How it talks to the backend

```
Browser ──► http://localhost:3000/api/v1/...  ──(Next.js rewrite)──► BACKEND_URL/api/v1/...
```

- `next.config.ts` forwards `/api/v1/*` and `/uploads/*` to `BACKEND_URL`. For the browser everything is one
  origin, so the backend's **httpOnly cookies** (`access_token`, `refresh_token`) just work. JavaScript never
  sees a token, and nothing is kept in localStorage.
- The backend checks the `Origin` header on POST/PATCH/DELETE (CSRF). The frontend address
  (`http://localhost:3000`) must be in the backend's `CORS_ORIGINS`.
- `lib/api.ts` is the only fetch client:
  - it sends cookies, parses JSON and turns errors into `ApiError` (Bangla `message` + `requestId`, which the backend sends only to a SUPER_ADMIN, v1.24);
  - on 401 it calls `POST /auth/refresh` once (shared by parallel requests) and retries once.
- `lib/endpoints.ts` has one typed function per endpoint. The types come from `lib/api-schema.ts`, which is
  generated from `docs/openapi.json`; `lib/types.ts` gives them short names.
- `AuthProvider` loads `GET /auth/me`. The `(app)` layout redirects:
  - without a session → `/login?next=…`;
  - with `mustChangePassword` → `/change-password`.
- Production: put nginx in front of both apps on one domain, or keep this rewrite with
  `BACKEND_URL` set **at build time**. The backend's `FRONTEND_URL`/`CORS_ORIGINS` must name the public
  frontend address.

## 5. End-to-end tests (Playwright)

Requirements:

- the backend runs on `BACKEND_URL` against its normal dev database, with:
  - `MAIL_DRY_RUN=true`, `NODE_ENV=development`, `SCHEDULER_ENABLED=true`;
  - no special rate limit: logged-in requests are counted per user (300 per minute each), so the default
    backend settings are enough;
- `.env.e2e` holds an ADMIN/SUPER_ADMIN login that has already changed its first password (needed to create the test officers).

```bash
cp .env.e2e.example .env.e2e      # fill in the admin login
npx playwright install chromium webkit   # once (@playwright/test is pinned to 1.61.1: see SPEC.md §13.9)
npm run test:e2e                  # starts `npm run dev` if it is not running yet
```

How it works:

- `e2e/global-setup.ts` makes sure the **dedicated test officers** exist, using the admin API only. They are never real officers:

  | Key          | Login                                        | Designation (priority)  |
  | ------------ | -------------------------------------------- | ----------------------- |
  | `officer`    | `e2e-officer@example.com`                    | Statistical Officer (7) |
  | `dd1`, `dd2` | `e2e-dd1@example.com`, `e2e-dd2@example.com` | Deputy Director (6)     |
  | `dg`         | `e2e-dg@example.com`                         | Director General (2)    |
  | `so`         | `e2e-so@example.com`                         | Statistical Officer (7) |
  - Since 2026-11-09 new accounts and admin resets get the **default officer password**, so no mail link is needed.
  - The tests read that password from `E2E_OFFICER_PASSWORD`, or else only the `DEFAULT_OFFICER_PASSWORD` line of `backend/.env`. It is never printed.
  - The setup saves one logged-in session per officer in the git-ignored `e2e/.state/` and reuses a saved session while it is still valid, so the tests do not log in over and over (the backend allows 10 logins per minute per IP).

- The tests only put test officers into meetings, so they never clash with real officers. Every meeting they create is cancelled again.
- `auth.spec.ts`:
  - login failure and success, the `?next=` redirect, logout;
  - officers on the default password get no redirect and see no banner;
  - the forced `/change-password` (SUPER_ADMIN only, simulated).
- `dashboard.spec.ts`: today's meeting, the week/month tabs, the phone menu.
- `meetings.spec.ts`: the form, the clash panels (red / green / amber), the conflict flow, and the outsider getting "সভাটি পাওয়া যায়নি".
- `no-icons.spec.ts`: no `<svg>`, icon element or icon symbol in the layout, sidebar, menus and pages (admin pages too) except the two header icons (bell, profile), and every other button has visible text.
- `reports.spec.ts`: period selector, Bangla ranges, PDF download with the server's file name.
- `profile.spec.ts`: edit with Bangla digits, charges list, photo upload/remove, pending notification email, change request create/cancel.
- `admin.spec.ts` (test admin `e2e-admin@example.com`):
  - an officer gets the 404 page on `/admin`;
  - the admin creates an officer who then logs in with the default password;
  - the SUPER_ADMIN cannot be touched, and an admin cannot deactivate or demote themselves;
  - a designation change request is approved; an own request cannot be approved.
- `header.spec.ts`: the two header icons: bell badge (Bangla digits, hidden at 0, "৯+"), labels and tooltips, both menus, phone width.
- `a11y.spec.ts`: a label on every field, modal keyboard handling (focus stays inside, Escape, focus returns), offline message, 404 page.
- Public pages only (no test officers needed): `E2E_SKIP_SETUP=1 npm run test:e2e -- --grep public`.
- Login limit (10 per minute per IP): the setup reuses saved sessions that are valid for at least 10 more minutes. After a cold start (all officers logged in again) it waits 60 s before the tests begin.
- The suite also passes against the production build: `npm run build`, copy `public` and `.next/static` into `.next/standalone`, run `PORT=3000 node .next/standalone/server.js`, then `npm run test:e2e`.

## 6. Conventions

- UI text only in `messages/bn.ts`; numbers and dates only through `lib/format.ts` (Bangla digits, Asia/Dhaka).
- Backend calls only through `lib/api.ts` / `lib/endpoints.ts`.
- Forms: zod schema in `lib/schemas.ts` with the same rules as the backend DTO.
- Small own components in `components/ui`. Keep keyboard focus visible, and label every field.

## 7. Browser security

- `proxy.ts` sends a Content-Security-Policy with a fresh nonce per request (only this origin; no frames, no
  plugins). Development also allows `'unsafe-eval'` and inline styles, which React and the Next.js dev overlay need.
- `next.config.ts` sends `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`
  and `Cross-Origin-Opener-Policy` on every response.
- Error pages: `app/not-found.tsx` (404), `app/error.tsx` and `app/global-error.tsx` (500); an offline banner
  appears when the browser loses its connection. A session that ends sends the user to
  `/login?next=…&reason=expired`.
