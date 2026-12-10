# BBS Meeting Schedule System — Project Specification

> Single source of truth for this project. Read this file before every task.
> Office: Bangladesh Bureau of Statistics (BBS) and Statistics & Informatics Division (SID).
> UI language: Bangla now (English later). Code, comments, API names: English.

---

## 1. Goal

An office-wide web application where every officer can create and manage meetings.
Meetings carry a **priority taken from the chair's designation** (the organizer's when the chair is
a guest officer or there is none, v1.5). Since v1.12 a clash with another meeting is **never blocked
because of priority**: the form warns, the meeting is saved, and the people concerned are informed and
may cancel or decide otherwise. Only the organizer's and the internal chair's own schedule blocks (§6.4, v1.13).
Every officer has a personal dashboard with today / weekly / monthly / yearly reports,
downloadable as PDF.

## 2. Repository layout

```
bbs-meeting/
├── SPEC.md            ← this file
├── README.md          ← overview, local setup, production deployment guide (Ubuntu details)
├── DEPLOY.md          ← deployment for Ubuntu (Part A) and Windows Server (Part B), v1.22.1 / v1.23 (§14)
├── deploy/            ← linux/ (systemd, nginx, backup script + cron), windows/ (NSSM, IIS, Caddy, backup, firewall),
│                        production .env examples, restore.md, check-npm-scripts.mjs (v1.22.1, v1.23)
├── scripts/           ← check-lockfile.mjs (v1.23: every lockfile entry has a version; runs in `npm run lint`)
├── CLAUDE.md          ← working rules for the AI assistant
├── docs/              ← API.md + openapi.json (generated), ERD.md, SECURITY.md
├── backend/           ← NestJS API + database (entities, migrations, seeds live here)
├── frontend/          ← Next.js app (see §13)
└── mobile/            ← Android app: Flutter WebView shell around the website (v1.25, see §15)
```

There is no separate database project: TypeORM entities, migrations and seeds are inside `backend/`.

## 3. Tech stack

| Layer | Choice |
|---|---|
| Runtime | Node.js 24 LTS, TypeScript (strict mode) |
| Backend framework | NestJS 11 (modules / controllers / services / DTOs) |
| ORM | TypeORM with migrations (`synchronize: false` always) |
| Database | PostgreSQL 16+ |
| Validation | class-validator + class-transformer (global `ValidationPipe`) |
| Auth | JWT access + refresh tokens, passwords hashed with argon2id |
| API docs | Swagger (OpenAPI) at `/api/docs` |
| Mail | Nodemailer over SMTP (settings in `.env`), sent through a DB outbox |
| Scheduling | `@nestjs/schedule` (outbox worker every minute, daily outbox cleanup, meeting auto-complete every 15 min, v1.23: storage cleanup 02:00 Asia/Dhaka + hourly storage warning check, v1.26: meeting reminders every 5 min); off when `SCHEDULER_ENABLED=false`. A job never crashes the app or blocks other jobs; a temporary DB connection error is logged once as a short WARN and retried on the next tick (`common/scheduling/scheduled-job.ts`) |
| Tests | Jest unit tests (mocks) + e2e tests on a separate database `DB_NAME_TEST` (`backend/.env.test`) |
| PDF | Puppeteer (HTML → PDF) — required so Bangla text shapes correctly; fonts embedded from `backend/assets/fonts/`: **NikoshBAN** for Bangla, **Tinos** for English (no internet fonts, §13.10) |
| OCR (v1.21) | `tesseract.js` (WASM, `ben`+`eng` traineddata in `backend/assets/tessdata/`, Apache-2.0), `pdfjs-dist` (legacy Node build), `@napi-rs/canvas` (render fallback) — npm only (v1.22: `mammoth` / DOCX removed), no system tools (§6.12) |
| Push (v1.26, optional) | `firebase-admin` (Firebase Cloud Messaging) — only `modules/push/firebase-sender.ts` imports it; tests map it to `backend/test/mocks/firebase-admin.ts` |
| AI notice reading (v1.21 part 2, optional) | `@anthropic-ai/sdk` (structured output), `zod` (reply validation) — §6.12, §6.13 |
| Frontend | Next.js (App Router), TypeScript, Tailwind CSS |
| Timezone | Store `timestamptz` (UTC). Display and compute "today/week/month" in `Asia/Dhaka`. |

## 4. Backend folder structure

```
backend/
├── src/
│   ├── main.ts                  bootstrap; app.setup.ts: prefix /api/v1, helmet/CSP, CORS, cookies, request id,
│   │                            ValidationPipe, Swagger (+ basic auth in production), /uploads static files
│   ├── app.module.ts            global guards: Throttler → Origin (CSRF) → JwtAuth → Roles; exception filter
│   ├── config/                  env validation schema + production safety checks
│   ├── database/
│   │   ├── data-source.ts       TypeORM DataSource for CLI (migrations)
│   │   ├── entities.ts          explicit entity list (app + CLI)
│   │   ├── migrations/
│   │   └── seeds/               seed scripts (+ seed data files that are git-ignored)
│   ├── common/
│   │   ├── decorators/          @CurrentUser(), @Roles(), @Public(), @AllowPendingPasswordChange() (SUPER_ADMIN)
│   │   ├── guards/              JwtAuthGuard, RolesGuard, OriginGuard
│   │   ├── filters/             global exception filter (Bangla messages, requestId, no leaks)
│   │   ├── interceptors/        upload error translation
│   │   ├── middleware/          request id + access log
│   │   ├── logging/             TypeORM logger that never logs query parameters
│   │   ├── pipes/               ValidationPipe factory, UUID pipe
│   │   ├── dto/                 PaginationQueryDto, PaginatedResponseDto, transforms
│   │   └── utils/               time (Asia/Dhaka ranges), phone (01XXXXXXXXX), digits, password, token, html, sql
│   └── modules/
│       ├── auth/                login, tokens, password reset / set-password links
│       ├── users/  profile/  designations/  wings/  change-requests/
│       ├── meetings/            includes the conflict engine (conflict-engine.service.ts + meeting-rules.ts)
│       ├── decisions/           meeting minutes "সভা কার্যবিবরণী" (v1.11 as "decisions", renamed v1.13, §6.9)
│       ├── notices/             uploaded meeting notice "সভার নোটিশ" (v1.13, §6.8)
│       ├── attachments/         other attachments "অন্যান্য সংযুক্তি" (v1.17, §6.11)
│       ├── notice-extract/      fill the meeting form from the notice (v1.21, §6.12): extractors (OCR / AI), OCR, parser, matching
│       ├── settings/            app-wide settings, key-value table app_settings (v1.21 part 2, §6.13)
│       ├── notifications/       NotificationsService.notify + channels (in-app, e-mail, v1.26 push)
│       ├── push/                v1.26: device tokens, Firebase sender, /devices API, AfterCommit
│       ├── mail/                outbox entity, worker, templates, admin outbox API
│       ├── reports/             summaries + PDF (Puppeteer)
│       ├── admin/               dashboard stats
│       ├── audit/               audit log (write + read API with redaction)
│       └── health/
├── test/                        e2e tests, test-database setup
└── scripts/                     openapi export, docs/API.md generator
```

Each module: `*.module.ts`, `*.controller.ts`, `*.service.ts`, `dto/`, `entities/`.
Generated docs: `docs/openapi.json` (`npm run openapi:export`), `docs/API.md` (`npm run docs:api`),
`docs/SECURITY.md` (§9 item by item), `docs/ERD.md`.
Controllers stay thin; business rules live in services. Every endpoint has Swagger decorators
(`@ApiTags`, `@ApiOperation`, `@ApiResponse`, DTO `@ApiProperty`).

## 5. Roles and permissions

| Role | Who | Can do |
|---|---|---|
| `SUPER_ADMIN` | `admin@bbs.gov.bd` (seeded) | Everything. Cannot be demoted or deactivated by anyone. |
| `ADMIN` | Officers promoted from the admin dashboard | Manage users, designations, wings, approve change requests, see all meetings and the office report (always the whole office, §6.10). Cannot change SUPER_ADMIN. |
| `OFFICER` | Every officer | Own profile, create meetings, edit/cancel meetings they organize or chair (internal chair, v1.10), see meetings they are part of, own reports; the office report only when their designation allows it (v1.15, §6.10). |

- Accounts are created **only by admins**. No self-registration.
- Seeded super admin has `mustChangePassword = true`; until changed, only `/auth/change-password`, `/auth/me` and `/auth/logout` work.
  Since 2026-11-09 this forced change exists **only for the SUPER_ADMIN**: officers and admins never get it (§6.2).
- Admins can promote/demote other officers to/from `ADMIN` from the dashboard.

## 6. Domain rules

### 6.1 Designations and priority
- Priority lives in the `designations` table, never in code. Lower number = higher priority.
- Admin can add designations and change priorities from the dashboard.
- "(ভারপ্রাপ্ত)" / "(চলতি দায়িত্ব)" / "(in charge)" / "(current charge)" are stored as a free-text
  `designationRemark` on the user. They do **not** change priority.
- Roles such as "Focal Point Officer" are additional charges, not designations.
- **Priority numbers are never shown (v1.5, owner decision 2026-11-16)** in the UI, mails, bell
  notifications or PDFs — not on the profile, in designation selects (profile change request, admin
  user form, admin change requests), the meeting form / detail, the কনকারেন্ট সভা pages and panels or
  the office report. The ONLY place a priority is shown and edited is Admin → "পদবি ও অগ্রাধিকার".
  The API still returns priorities (the logic is unchanged). Test: `e2e/priority-hidden.spec.ts`.

Initial seed (final list approved by the owner; admins can still change it later from the admin panel):

| Priority | Designation (bn) | Designation (en) |
|---|---|---|
| 1 | সচিব | Secretary |
| 2 | মহাপরিচালক | Director General |
| 3 | উপমহাপরিচালক | Deputy Director General |
| 4 | পরিচালক | Director |
| 5 | যুগ্মপরিচালক | Joint Director |
| 5 | সিস্টেম এনালিস্ট | System Analyst |
| 5 | সিনিয়র প্রোগ্রামার | Senior Programmer |
| 6 | উপপরিচালক | Deputy Director |
| 6 | মেইন্টেন্যান্স ইঞ্জিনিয়ার | Maintenance Engineer |
| 6 | প্রোগ্রামার | Programmer |
| 7 | পরিসংখ্যান কর্মকর্তা | Statistical Officer |
| 7 | সহকারী প্রোগ্রামার | Assistant Programmer |
| 7 | কার্টোগ্রাফার | Cartographer |
| 7 | গ্রাফিক রিপ্রোডাকশন অফিসার | Graphic Reproduction Officer |
| 7 | স্টাফ অফিসার | Staff Officer |

On re-run, the seed updates the priority of an existing designation to match this table.

### 6.2 Profiles
- **Login email** = user id. Unique (case-insensitive: stored lowercase). **Since v1.26 part C (owner request
  2026-12-07) the officer changes it on the profile without admin approval**: new address + current password
  (`POST /profile/login-email`, 5 per user per hour) → checks: valid format, not the current one, not used by any other
  account → a verification link (single use, 24 h, only its SHA-256 stored in `users.loginEmailTokenHash`) goes to the
  NEW address; `users.pendingLoginEmail` holds it. The login email changes only when the link is clicked
  (`GET /profile/login-email/verify`, public, `/verify-login-email` page); until then the profile shows
  "যাচাইয়ের জন্য অপেক্ষমাণ: <new email>" with "আবার পাঠান" (fresh link, the old one stops working) and "বাতিল".
  After the change: the OLD address gets "আপনার লগইন ইমেইল পরিবর্তন করা হয়েছে" (time in Asia/Dhaka, new address
  masked), audit `LOGIN_EMAIL_CHANGED`; existing sessions stay valid; the password does not change. Admins still edit
  any user's login email directly (`PATCH /users/:id`), which drops a pending self-service change.
  Admins no longer receive login-email change requests; `LOGIN_EMAIL` requests are refused (400) and old ones cannot
  be approved (409). Migration `LoginEmailSelfService1796000000000` cancelled every PENDING `LOGIN_EMAIL` request with
  a Bangla note shown in the officer's history (+ one audit entry each, actor = system): they were never verified, so
  they are not applied.
- **Notification email** = where all mail goes. Officer can change it; the new address becomes active
  only after clicking a verification link sent to it (token hashed, expires in 24 h, single use).
  The current address gets a short "change requested" notice.
- **Mobile numbers** are stored as `01XXXXXXXXX` (Bangla/English digits and `+880` accepted on input).
- Officer can edit directly: name (bn/en), photo, mobile, office phone, fax, wing, designation remark,
  password, notification email (with verification). Additional charges are **admin only** since v1.16 (below).
- **Additional charges — structured (v1.16, owner decision 2026-11-20).** Each row of `user_additional_charges` has a
  designation (required, from the designations list), an optional wing and an optional note (free text, e.g.
  "বিকল্প", "চলতি দায়িত্ব"; max 300); at most 20, no charge twice (same designation and wing). Only an admin edits
  them (Admin → officer add / edit form; `POST /users`, `PATCH /users/:id` with `additionalCharges:
  [{ designationId, wingId?, note? }]`, replacing the whole list); `PATCH /profile` refuses them (400) because a
  charge's designation grants office report scope (§6.10). Until v1.15 officers could edit them as free text.
  - Shown everywhere as "[পদবি] (অতিরিক্ত দায়িত্ব), [উইং]" + " — [note]" (en "[Designation] (additional charge),
    [Wing]"; names by the §13.15 display rule; `frontend/lib/additional-charge.ts`): profile (read-only, "অতিরিক্ত দায়িত্ব
    শুধু অ্যাডমিন বদলাতে পারেন।"), admin officer detail.
  - Migration `StructuredAdditionalCharges1795200000000`: `description` became `note` (the old text is kept; nothing
    deleted); `designationId`, `wingId` (both RESTRICT), `needsReview`; check "a designation unless needs review". Old
    rows were matched by `modules/users/additional-charge-match.ts` (also used by the seed): a designation / wing name as
    a WHOLE word; exactly one designation → matched; none or several designations, or several wings → `needsReview`
    (designation null); a designation name inside a wing name ("Director General's Office") never counts. Dev database
    2026-11-20: 16 rows → 1 matched, 15 need review (counts only).
  - Needs review: amber badge "যাচাই দরকার" in the form, the detail and the users list; Admin filter "অতিরিক্ত দায়িত্ব:
    যাচাই দরকার" (`GET /users?chargesNeedReview=true`, `chargesNeedReview` on every user row). Untouched rows stay; once
    the admin changes the list every row needs a designation.
- **Designation change** needs admin approval (it changes priority). Until approved, the old designation applies.
- **Default password (owner decision 2026-11-09):** every officer account (OFFICER and ADMIN, never the
  SUPER_ADMIN) uses one default password, `DEFAULT_OFFICER_PASSWORD` from the environment (never in code,
  docs, logs or mails). Seeded officers, accounts created by an admin (`POST /users`) and admin resets
  (`POST /users/:id/reset-password`, which also ends all sessions) get it with `mustChangePassword = false`
  and `users.passwordIsDefault = true`. There is **no forced change and no reminder** in the UI. Officers may
  still change their password voluntarily (`/change-password`); that, or a forgot-password link, sets
  `passwordIsDefault = false`. Mails say "অফিস থেকে জানানো Default Password" — never the password.
  Admins see `passwordIsDefault` in `GET /users` (filter `?passwordIsDefault=true`) and the user detail.
  Existing data: `npm run users:apply-default-password -- --dry-run | --yes` (OFFICER/ADMIN, not the SUPER_ADMIN,
  not test accounts ending in `@example.com`; revokes their sessions; one audit entry with the count).
- Change request flow (designation only since v1.26 part C): officer submits → admins get bell notification + email →
  admin approves (optional note) or rejects (**note required**, owner decision 2026-11-09) → on approve the change is
  re-validated and applied automatically → officer is notified. Only one PENDING request per type per officer; the
  officer can cancel a PENDING request. An admin cannot approve their own request.

### 6.3 Meetings
- Fields: title, agenda (text), start, end, venue (field `room`, shown as "স্থান" / "Venue"; free text typed
  manually, **required since v1.9**, §13.17), optional online link,
  organizer (creator), optional chairperson (an officer OR one guest officer, §6.7), participants
  (officers), guest officers (§6.7), notes/minutes, status.
- Status: `SCHEDULED`, `CANCELLED`, `COMPLETED`. Only `SCHEDULED` meetings take part in conflict checks.
- **Meeting priority comes from the chair (v1.5, owner decision 2026-11-16)** — `meeting.priority` is a
  snapshot stored on the meeting (`meeting-rules.ts` `meetingPriority()`):
  - the chair is an internal officer → the chair's designation priority (higher or lower than the organizer's);
  - the chair is a guest officer, or there is no chair → the organizer's designation priority.
  - Taken on create; taken again on edit **only when the internal chair changes** (then the conflict check
    re-runs with the new priority, even if time and people are the same). Otherwise it stays a snapshot
    (later designation changes do not touch it). Meetings created before v1.5 were **not** backfilled.
  - When an internal officer other than the organizer becomes chair (create or edit), that chair gets a
    separate bell + mail notice (`MEETING_CHAIR_ASSIGNED`): "আপনাকে “[শিরোনাম]” সভার সভাপতি করা হয়েছে,
    তাই সভাটি আপনার পদবির অগ্রাধিকার পেয়েছে। ([তারিখ, সময়])" — no number. Audit entry
    `MEETING_CHAIR_PRIORITY_APPLIED` (actor, meeting, before `{priority}`, after `{chairId, priority}`).
- Every officer creates their own meetings. There is **no "on behalf of" option**: nobody can create a meeting
  for someone else. Choosing a chair is how a meeting gets a higher (or lower) priority.
- Only the organizer or an admin can complete a meeting. **Edit and cancel (v1.10, owner decision 2026-11-17):**
  the organizer, the **internal chair** (`meetings.chairId`, an officer) or an admin. A guest chair has no login,
  so this never applies to guests. Checked in `MeetingsService.assertCanManage` (403 `NOT_ORGANIZER_OR_CHAIR`
  for others; complete keeps `NOT_ORGANIZER`); the audit log records the real actor; the usual notices
  (update / cancel / chair assigned, everyone except the actor) and the chair-priority rules (§6.3) apply
  unchanged. Admin rights are unchanged.
- `end` must be after `start`. Meetings cannot be created in the past.
- Room is **not** checked for conflicts.
- People of a meeting = organizer ∪ chair ∪ participants; the organizer always has a `meeting_participants`
  row (role `ORGANIZER`). Duration at most 12 h; start at most 5 minutes in the past. SUPER_ADMIN (no
  designation) cannot organize or be invited. Meetings that already ended cannot be edited, only completed.
- Visibility: only the meeting's people and admins can open a meeting; everyone else gets 404 (exception: the
  notice and minutes file routes answer 403, §6.8, §6.9).
- A job every 15 minutes completes SCHEDULED meetings that ended more than 1 hour ago.

### 6.4 Conflict engine (the core rule)
A conflict exists when the **same officer** (organizer, chair or participant) is in two `SCHEDULED`
meetings whose time ranges overlap: `A.start < B.end AND B.start < A.end`.

When meeting **N** (priority `p`) is created or its time/people change, for every overlapping
meeting **E** that shares at least one officer (v1.12, owner decision 2026-11-19 — "warn, don't block"):

| Case | Result |
|---|---|
| **Lead rule** (organizer v1.12, chair v1.13): N's organizer **or N's internal chair** is E's organizer or E's **internal chair** | N is **blocked**, whatever the priorities. API returns `409 Conflict` with a message naming the role: organizer busy → `TIME_CONFLICT_BLOCKING` "আয়োজক একই সময়ে আরেকটি সভার আয়োজক বা সভাপতি।" / "The organizer is already the organizer or chair of another meeting at this time."; only the chair busy → `TIME_CONFLICT_CHAIR_BLOCKING` "সভাপতি একই সময়ে আরেকটি সভার আয়োজক বা সভাপতি।" / "The chair is already the organizer or chair of another meeting at this time." The list of these meetings (`blocking`) carries `blockedBy` (`ORGANIZER` and/or `CHAIR`). Nothing is saved. Checked on create and on **every edit that changes the time or the chair** (v1.13; before: only time changes, organizer only). |
| Any other shared officer (members, N's organizer or chair who is only a **member** of E), **any priority** | **Never blocked.** N is saved. One `meeting_conflicts` row (status `PENDING`) per shared officer, kept (never duplicated) while the overlap lasts. Informational notices (below). |

- If any clash is blocking, the whole request is rejected (even if other clashes would only warn).
- Record orientation: the meeting with the smaller priority number is "higher"; on **equal priority** the
  existing meeting E stays "higher" and N is "lower". Priorities (the snapshots of §6.3) are used only for this
  and for the notice wording.
- Notice recipients (bell + email, once per person even with several roles): every newly affected shared
  officer, and the organizer of the lower-priority meeting — on equal priority **both** organizers, each about
  their own meeting. On equal priority both organizers also see the record in `GET /conflicts/mine`.
- **Conflict notice (v1.5, recipients since v1.12 as above):** below, E = the recipient's ("lower") meeting and
  N = the other one. Title "সময় কনফ্লিক্ট: [E-এর শিরোনাম]", body
  "সময় কনফ্লিক্ট: একই সময়ে [শেয়ার্ড ব্যক্তির নাম]-এর [পদবি] মহোদয়ের সাথে আরেকটি সভা আছে ([তারিখ, সময়])।
  আপনি চাইলে আপনার সভা “[E-এর শিরোনাম]” বাতিল করতে পারেন অথবা অন্য সিদ্ধান্ত নিতে পারেন।"
  [পদবি] = designation of N's internal chair, else N's organizer. A shared officer reads "আপনার" (or
  "আপনার ও [নাম]-এর") and, when not E's organizer, "… সভাটি বাতিলের জন্য আয়োজককে বলতে পারেন …". N's title
  appears as "আরেকটি সভা (“…”)" only for people invited to N. The conflict stays PENDING until it
  resolves by itself; cancel / reschedule stay on the কনকারেন্ট সভা page. Guest officers are never part of
  the check and never get this notice.
- `POST /meetings/check-conflicts` runs the same logic without saving (used by the form to warn live).
  Response (v1.12): `{ allowed, blocking, warnings }` — `blocking` = lead-rule clashes (saving gives 409; each with
  `blockedBy`, v1.13), `warnings` = all other clashes (saving works). The lead rule applies when there is no
  `meetingId`, or the times or the chair differ from the stored meeting.
- A pending conflict is marked `RESOLVED` automatically when E is cancelled, rescheduled out of the
  overlap, or the shared officer is removed from E.
- Every participant is notified when invited, when time/room changes, and when a meeting is cancelled.
- The conflict check and the insert run inside one DB transaction to avoid race conditions; the transaction
  takes `pg_advisory_xact_lock` per person (sorted), so two parallel requests for the same organizer or chair cannot
  both pass the lead rule (v1.12).
- Touching meetings (10:00–11:00 and 11:00–12:00) do not overlap. The engine re-runs on update only when the
  time, the people or the chair change; the meeting never clashes with itself. Rules: `meeting-rules.ts`
  (`blockedRoles`, `classifyClashes`, `blockingRole`), tests `meeting-rules.spec.ts`, `meetings.service.spec.ts`,
  `test/notices.e2e-spec.ts` (v1.13 chair cases).
- 409 body: `{ message, code, blocking: [{ meetingId, title, startAt, endAt, priority, organizer, sharedOfficers, blockedBy }] }`.
  Titles of other meetings are shown only to their people and admins ("অন্য একটি সভা" otherwise); the same
  rule applies to the conflict notice (N's title only for N's invitees).
- A PENDING conflict is also RESOLVED when either meeting is completed or moved, or the shared officer is
  removed from either meeting, or (v1.5, after a chair change) the higher meeting no longer has a
  larger priority number than the lower one (the engine then records the clash again the right way round;
  equal priority stays valid, v1.12).

### 6.5 Notifications
- Channels: in-app bell (always) and email (to the notification email).
- Email goes through a DB outbox (`email_outbox`). A scheduled worker sends pending mail every minute,
  retries with backoff up to 5 times, and records the last error. Creating a meeting never waits for SMTP.
  - The worker claims up to 20 due rows with `SELECT … FOR UPDATE SKIP LOCKED`, so two workers never send
    the same mail. Retry after 1, 5, 15, 60 minutes; FAILED after the 5th attempt. `lastError` is short and
    never contains SMTP credentials. Admins can retry FAILED mail.
  - After a mail is SENT its body (`html`, `text`) is set to NULL; a daily job deletes SENT rows older than
    30 days.
  - `MAIL_DRY_RUN=true`: no SMTP connection; only the masked recipient and subject are logged and the mail is
    marked SENT (in development a copy is written to the git-ignored `backend/tmp/mail-preview/`).
  - Every user-targeted message goes through `NotificationsService.notify(userIds, message, channels)` and
    e-mail always goes to the user's verified notification email.
- Mail templates: one Bangla HTML layout (BBS header, footer "এটি স্বয়ংক্রিয় বার্তা, উত্তর দেবেন না") with a
  plain-text version; all user-provided text is HTML-escaped. **No mail ever contains a password.**
- Channel code is pluggable (`NotificationChannel` interface) so SMS/WhatsApp can be added later.
- **Push to the Android app (v1.26 part A, owner request 2026-12-07):** a third channel `PUSH` (`PushChannel`).
  - **One hook:** `NotificationsService.notify()` adds `PUSH` whenever `IN_APP` is among the channels, so every bell
    notification also goes to the officer's phones (invitation, change, removed, cancelled, chair, concurrent meeting,
    minutes uploaded, change requests, storage warnings). E-mail-only messages (account / password mails) never become
    a push. Guest officers get no push (they are mailed directly, never through `notify()`). Inactive users get nothing.
  - **After commit:** meeting notices run inside the meeting's transaction; the push is queued on that transaction
    (`modules/push/after-commit.ts`, a TypeORM subscriber) and sent in the background only after COMMIT — dropped on
    ROLLBACK. Firebase errors never block or fail the action; one short WARN line, never a token.
  - **Message:** Bangla title + short body (meeting title, date/time, venue — one per line; other messages: the bell
    title + the body shortened to 240 characters); `data` `{ type, meetingId?, url }` (`url` = the bell link, else
    `/notifications`); Android channel `meetings`, priority high. `sendEachForMulticast` in batches of 500; tokens
    Firebase calls unregistered / invalid are deleted.
  - **Reminders (bell + push, never e-mail; owner decision 2026-12-07 after the part A review):**
    `MeetingReminderService`, cron every 5 min, SCHEDULED meetings, to their officers (organizer, chair, members) through
    `notify(…, [IN_APP])`, so the bell entry and the push are created together (officers on an iPhone, without the app
    or who denied notifications still see the reminder in the bell). Bell title "সভার রিমাইন্ডার: <title>" when the start
    is more than 1 h and at most 24 h away and the meeting was created at least 24 h before its start; "সভা শীঘ্রই শুরু
    হবে: <title>" when it starts within the hour (the push title is the part before the colon). Idempotent: a row in
    `meeting_reminders` (unique meetingId + kind + startAt) is inserted with `ON CONFLICT DO NOTHING` before sending, so
    a reminder goes out at most once, also across restarts; a new start time gets new reminders. Off only when
    `SCHEDULER_ENABLED=false` (runs also when push is disabled: then bell only).
  - **Config:** `FIREBASE_SERVICE_ACCOUNT_FILE` (absolute path, optional). Unset / unreadable / not a service-account
    file → push disabled, one startup WARN naming the problem (never the content); `GET /health` shows `push`.
  - **Devices:** one row per phone token; registering a token known for another user moves it (shared phone / account
    switch); at most 10 phones per user (least recently seen removed). Logout inside the app removes the token first
    (§15).

### 6.6 Reports
- Periods: `day`, `week` (Sunday–Saturday), `month`, `year` (Jan–Dec). All in Asia/Dhaka.
  **The fiscal year was removed in v1.15** (owner decision 2026-11-20): UI tabs, API option, PDF title and texts.
  An old call with `period=fiscal-year` gets 400 `PERIOD_INVALID` "period day, week, month অথবা year হতে হবে।
  fiscal-year আর সমর্থিত নয়।" / "… fiscal-year is no longer supported."; an old `/reports?period=fiscal-year` link
  opens the month.
- Officer report: meetings I organized / attended, counts by status, total hours, conflicts raised against my meetings.
- Office report "অফিস রিপোর্ট" (v1.15, §6.10): admins and the designations with office report access.
- PDF for every report: the schedule "কর্মসূচি" (v1.14, below); since v1.17 it opens in the file viewer panel
  ("PDF দেখুন", §13.22), whose Download button saves it. The PDF routes send it `inline` with the same file name.
- Guest officers (v1.5): every meeting row of the day/week/month/year reports (web pages) shows
  its chair (`chairNameBn`: the internal chair, else the guest chair's name) and, under the meeting, its
  guests as "অতিথি কর্মকর্তা: নাম — পদবি; …" (the PDF shows only a guest **chair**, v1.14). Guests are never counted in any total or statistic and have
  no dashboard or report of their own.
- The dashboard opens on **today's meetings** by default, filtered to "চলমান" (scheduled) meetings (v1.15, §13.20).
- **Custom date range (v1.15, owner decision 2026-11-20):** every report endpoint (JSON and PDF, mine and office)
  also accepts `?from=YYYY-MM-DD&to=YYYY-MM-DD` (Asia/Dhaka calendar days, **both inclusive**: `[from 00:00, the day
  after to 00:00)`); when either is given it replaces `period` / `date`. Rules (`reports/report-period.ts`
  `validateRange` / `resolveRange`, mirrored in the frontend): both dates — else 400 `RANGE_INCOMPLETE`
  "শুরুর তারিখ ও শেষ তারিখ দুটোই দিন।"; the end not before the start — `RANGE_END_BEFORE_START` "শেষ তারিখ শুরুর
  তারিখের আগে হতে পারে না।" / "End date cannot be before start date."; at most 2 years (2025-01-01 – 2026-12-31 is
  allowed, one more day is not) — `RANGE_TOO_LONG` "সময়কাল সর্বোচ্চ ২ বছর হতে পারে।". The answer's `period.period` is
  `custom`, `labelBn` "১ নভেম্বর ২০২৬ – ১৫ ডিসেম্বর ২০২৬", file names `meeting-report-2026-11-01_2026-12-15.pdf`.
  The PDF title for a custom range is "বাংলাদেশ পরিসংখ্যান ব্যুরো — কর্মসূচি" and সময়কাল shows the chosen dates.
- A meeting belongs to a period when its **start** lies in the Asia/Dhaka range `[start, end)` from
  `common/utils/time`; `?period=day|week|month|year&date=YYYY-MM-DD` (default: month, today).
- Hours count SCHEDULED and COMPLETED meetings (cancelled meetings take no time).
- Officer report: totalMeetings, organized, attended, byStatus, totalHours, conflictsRaisedAgainstMyMeetings,
  conflictsIRaised, byDay, plus a paginated meeting list with my role.
- Office report: rebuilt in v1.15 (§6.10); the old byDesignation, top 10 organizers, conflict counts and the
  `designationId` filter are gone.
- **PDF "কর্মসূচি" (v1.14, owner decision 2026-11-19; layout `docs/samples/report-schedule-sample.html` and
  `docs/samples/saptahik-kormosuchi-nomuna.pdf`).** For "my report" (`/reports/me/pdf`); since v1.15 the office report has its
  own PDF (§6.10). Code: `reports/pdf/schedule-format.ts` (pure rules),
  `report-template.ts` (HTML), `schedule-pdf.ts` (two passes), `PdfService.measure()`.
  - **Page:** A4 landscape, margins 14/14/16/14 mm, always Bangla (whatever the UI language), NikoshBAN for Bangla and
    Tinos for Latin (embedded, §13.10), Bangla digits for system numbers, user text as typed (§13.11), no logo. Footer:
    page numbers only, centered, "১/২".
  - **Header (centered):** green (`#016B4F`) bold title "বাংলাদেশ পরিসংখ্যান ব্যুরো — [type]": দৈনিক কর্মসূচি (day),
    সাপ্তাহিক কর্মসূচি (week), মাসিক কর্মসূচি (month), বার্ষিক কর্মসূচি (year; the fiscal year
    was removed in v1.15); a custom date range (v1.15) has just "বাংলাদেশ পরিসংখ্যান ব্যুরো — কর্মসূচি". The old title "সভা প্রতিবেদন" is gone. Then label : value lines aligned on the colon:
    কর্মকর্তা = "জনাব " + the **downloading user's** Bangla name (for the office report: the admin, not the filters);
    পদবি = their Bangla designation + " মহোদয়" **only** when its priority is 1, 2 or 3 (no designation → "—"; the number
    itself is never shown, §6.1); সময়কাল = the period label; প্রস্তুতের সময় = "d MMMM yyyy, HH:mm" (Asia/Dhaka). Then a green rule.
  - **One table** (no summary or other tables), columns: "তারিখ ও দিন" (dd/mm/yyyy, the Bangla weekday on the next
    line; one cell with rowspan per day) · "সময়" (day part + start time "hh.mm", 12-hour clock, two-digit hour: সকাল
    before 12:00, দুপুর 12:00–14:59, বিকাল 15:00–17:59, সন্ধ্যা 18:00–19:59, রাত from 20:00) · "বিষয়" (the title as typed,
    centered) · "সভাপতি/ প্রধান অতিথি" ("জনাব [name]" and the designation on the next line: the internal chair, or the
    guest chair's name and designation; no chair "—"; never "মহোদয়" in the table) · "আয়োজক" (the organizer's Bangla
    wing, else designation, §13.17) · "স্থান" (the venue or "স্থান উল্লেখ নেই").
  - **Rows:** the meetings of the report's scope and period **without cancelled ones**, sorted by start time; at most
    1000 rows (then a note "প্রথম …টি সভা দেখানো হয়েছে (মোট …টি)।"). No meetings: "এই সময়ে কোনো সভা নেই।".
  - "জনাব" is put before every person's name (header and table), never twice (a name already starting with "জনাব").
  - **Pages:** rows never split, the table header repeats on every page, and a day whose rows continue on a new page
    gets its date cell again there. Chromium does not repeat a rowspan cell, so the PDF is made in two passes: the
    header block, the table header and every row are measured in the same browser (print media, page width; page
    JavaScript stays off, DevTools reads the heights), `paginateRows()` splits the rows, and one table per page is printed.
  - One shared browser, max 2 renders/measurements at once, 30 s timeout, JavaScript off and all network requests
    blocked; file names unchanged (`meeting-report-2026-11.pdf`, `office-meeting-report-2026-11.pdf`). v1.17:
  `Content-Disposition: inline; filename="…"` (was `attachment`), `X-Content-Type-Options: nosniff`,
  `Cache-Control: private, no-store`.
  - Sample with fictional data: `npm run pdf:sample` → `backend/tmp/report-samples/schedule-sample.pdf` (git-ignored).
  - Tests: `schedule-format.spec.ts`, `report-template.spec.ts`, `test/reports-admin.e2e-spec.ts`, `test/language.e2e-spec.ts`.

### 6.7 Guest officers — "অতিথি কর্মকর্তা" (v1.5, owner decision 2026-11-16)
People invited to a meeting who are not in the database. They never log in.
- Table `meeting_guests` (§7). Create/update DTOs take an optional `guests` array (on update it replaces
  the whole list): `name` (**required**, free text, trimmed, `normalizeBangla`, max 200 — a person's name or a
  description such as "পরিকল্পনা মন্ত্রণালয়ের একজন প্রতিনিধি", shown everywhere exactly as entered),
  **v1.24 (owner request 2026-12-02): `designation`, `organization` and `email` are optional** ('' = none;
  the email requirement was removed), optional `isChair`, `id` (the meeting's stored guest: keeps that row on
  update; without it a guest is matched by email, else it is new) and `guestContactId` (the guest directory entry,
  §6.15). At most 50 per meeting.
- **A guest without an email gets no mails at all** (`MeetingNotifierService.guests` skips it); the meeting page
  shows a muted "email নেই" / "no email" next to it. A display label is never built from designation or
  organization: the name field is the label (PDFs, lists, reports, mails).
- Rejected with a Bangla message: duplicate email in the meeting (case-insensitive; guests without one are not
  limited); an email that belongs
  to an existing account (login or notification email) — "select that officer from the list instead";
  more than one chair in total (officer `chairId` + a guest chair, or two guest chairs). When an update
  sends only one side (`chairId` or `guests`) and it sets a chair, the stored chair of the other kind is
  cleared; removing the guest who chairs leaves the meeting without a chair. The database enforces one
  guest chair (partial unique index) and "never both kinds" (deferred constraint triggers).
- A guest chair gives the meeting the organizer's priority (§6.3). Guests are not in the conflict check.
- Mail only (outbox, respects `MAIL_DRY_RUN`, `guestMeetingMail`): invitation (create or added), update
  (title / time / room / online link / agenda / chair changed), cancellation (with reason), removal. Each
  mail carries every detail (title, date and Dhaka time range, venue, online link, agenda, organizer — shown
  as the organizer's wing since v1.9, §13.17 —, chair) and no link that needs a login; never a password.
- `GET /meetings/:id` returns `guests` (chair first). The phrase for outside guests used before is never
  used; the term is always "অতিথি কর্মকর্তা" (checked by `wording.spec.ts`).

### 6.15 Guest directory "অতিথি তালিকা" (v1.24 part 3, owner request 2026-12-02)
Every guest officer ever added to a meeting, so they can be found again. Module `modules/guests/`.
- **Table `guest_contacts`** (§7): name (required free text), designation, organization, email (lower-case, unique when
  present), phone (all optional), `nameKey` / `organizationKey` (`guest-keys.ts`: normalizeBangla + nukta rules §13.13,
  zero-width joiners removed, lower case, punctuation → space, spaces collapsed), createdById, useCount, lastUsedAt.
  `meeting_guests.guestContactId` (→ guest_contacts, **ON DELETE SET NULL**). **The meeting keeps its own copy** of the
  guest's details: editing, merging or deleting an entry never changes past meetings, PDFs or reports.
- **Backfill** (migration `GuestDirectory1795700000000`, `guest-backfill.ts`): every existing meeting guest went into the
  directory, deduplicated by email (latest details, useCount = rows, createdById = first organizer), and was linked.
- **Saving** (`GuestContactsService.recordMeetingGuest`, inside the meeting transaction, one advisory lock): whenever a guest
  is added to a meeting (by hand or from the notice) the entry is found or created, its **empty** fields are filled
  (e.g. an email given later; stored values are never overwritten) and useCount / lastUsedAt are updated. Dedupe order:
  the picked entry (`guestContactId`); else the **same email**; else the **same name key + organization key** (organization
  may be empty; an entry with another email is a different person). A kept guest (edit) only fills empty fields.
- **Picked entries and hidden addresses:** a guest picked in the autocomplete (or linked by the notice fill) without a typed
  email gets the **stored** email for mails (`meeting_guests.emailFromDirectory`). Such an address is shown only to admins
  (`GET /meetings/:id` sends `email: null`, `hasEmail: true` to everybody else) and kept when the guest is sent back
  without one. A name match alone never fills an email. Error messages never name a directory address
  (`GUEST_DUPLICATE_CONTACT`).
- **Autocomplete** `GET /guest-contacts/suggest?q=&field=name|designation|organization` (every logged-in user, ≥ 2
  characters, 8 entries, most used first): **officers get only id, name, designation and organization** — email and phone
  are never sent to them; admins also get both.
- **Admin** (ADMIN and SUPER_ADMIN only, 403 for others): `GET /guest-contacts` (search, paged, with email and phone),
  `GET/PATCH/DELETE /guest-contacts/:id` (edit: email unique → 409, an officer's address → 400), `POST /guest-contacts/merge`
  `{ keepId, removeId }` (links move to the kept entry, its empty fields are filled, uses add up, the other is deleted).
  Page `/admin/guests` "অতিথি তালিকা" / "Guest list" (search, edit, select two → merge with "which to keep", delete).
- **Audit:** `GUEST_CONTACT_CREATE` (also from meetings, `source: 'meeting'`), `GUEST_CONTACT_UPDATE` (admin edits and
  fields filled from meetings), `GUEST_CONTACT_MERGE`, `GUEST_CONTACT_DELETE`.
- **Notice fill** (§6.12): officers are matched FIRST, then the directory (`match/guest-matcher.ts`, pure): a line equal to
  a stored name → sure; a person's name with the officer thresholds (+0.10 designation, +0.05 organization); a line without
  a name (a description) against the stored name. A **sure** guest match is in `participants.guestSure` and is **added
  automatically** as a guest (purple tag "অতিথি" / "Guest", the usual dismiss / undo); **possible** ones are in
  `maybe[].guestCandidates` with the button "<name> — অতিথি হিসেবে যোগ করুন". Only id, name, designation and organization
  of an entry are read for matching and sent back. The same entry on two lines → once, warning `DUPLICATE_GUEST`.
- Tests: backend `guest-keys.spec.ts`, `guest-backfill.spec.ts`, `guest-matcher.spec.ts`, `meeting-notifier.service.spec.ts`
  (no email → no mail), `meetings.service.spec.ts` (`matchGuests`), `test/guest-directory.e2e-spec.ts`,
  `test/meetings-v15.e2e-spec.ts` (only the name required); frontend `tests/unit/guest-entry.test.ts`,
  `notice-fill.test.ts`, `notice-review.test.ts`, `e2e/v124-guest-directory.spec.ts`, `e2e/v121-notice-fill.spec.ts`,
  `e2e/guests.spec.ts`.

### 6.8 Meeting notice "সভার নোটিশ" — uploaded file (v1.13, owner decision 2026-11-19)
The organizer uploads the official notice as a file (the system-generated notice PDF of v1.10 —
`GET /meetings/:id/notice.pdf`, its template, the Bangla calendar utility and the samples — was removed in v1.13;
the audit value `MEETING_NOTICE_EXPORTED` stays only so old audit rows keep their label). Module `modules/notices/`:
pure rules in `notice-rules.ts`, `notices.service.ts`, `notices.controller.ts`.
- **One file per meeting:** table `meeting_notice_files` (unique `meetingId`, §7). A new upload **replaces** the old file
  (old row deleted, new row inserted, old bytes removed after the commit).
- **Storage:** like the minutes (§6.9): `DECISION_UPLOAD_DIR/notices/<meetingId>/<random uuid>.<ext>`, folders 0700,
  files 0600, never served statically; a hard delete of the meeting removes the folder.
- **Files (v1.22, owner request 2026-11-29):** **only PDF, JPEG and PNG**, max **5 MB** — decided by the bytes with the
  same checker as the minutes (`decision-file.ts`, magic bytes + size). DOCX (accepted v1.13–v1.21), DOCM, every other ZIP,
  legacy `.doc` (OLE) and everything else → 400 `DECISION_FILE_BAD_TYPE` "শুধু PDF, JPG বা PNG ফাইল দেওয়া যাবে।" / "Only
  PDF, JPG or PNG files are allowed."; over 5 MB → 413 `DECISION_FILE_TOO_LARGE` "ফাইল সর্বোচ্চ ৫ MB হতে পারে।" / "The
  file can be at most 5 MB." (the same two messages for the notice, the other attachments, the minutes and the notice
  extraction; `docx.ts`, the macro check and `DECISION_FILE_MACRO`, `NOTICE_FILE_TOO_LARGE`, `ATTACHMENT_FILE_TOO_LARGE`
  were removed). **DOCX files stored before v1.22 stay downloadable** (always as an attachment, below). Images are
  re-encoded without EXIF. Original name sanitized; SHA-256 stored. Same upload rate limit as the minutes (30 per user per hour).
- **Big photos (v1.27 part B, owner request 2026-12-10):** in the notice field (browser and app) a JPG / PNG over 5 MB is
  not refused but made smaller in the browser first (`frontend/lib/image-shrink.ts`: canvas, long side ≤ 3000 px, EXIF
  rotation applied, JPEG quality 0.85, then 0.75 / 0.65 only if still too large; the name becomes `<name>.jpg`), with
  the status "ছবিটি ছোট করে Upload করা হচ্ছে" (§13.12: "Upload" in English inside sentences). A PDF over 5 MB is still refused with the usual
  message. The other attachments keep the plain check.
- **Camera scan (v1.27 part B):** inside the Android app 1.2.0+ the field shows "ক্যামেরা দিয়ে স্ক্যান করুন" /
  "Scan with camera" next to the file input (§15); the scanned file then goes exactly the way of a chosen file
  (same checks, upload, "নোটিশ থেকে পূরণ করুন", review cards).
- **Permissions:** upload, replace and remove — **only the meeting's organizer** (not the chair, not admins unless they
  organize it): 403 `NOTICE_CHANGE_FORBIDDEN`. **Cancelled** meetings are frozen: 409 `NOTICE_CANCELLED` (upload,
  replace and remove). Download — the meeting's people and admins (others 403 `NOTICE_FORBIDDEN`, unknown meeting
  404), **also for cancelled meetings** when a file exists; no file → 404 `NOTICE_NOT_FOUND`.
- **Download:** `GET /meetings/:id/notice`. v1.17: the **type alone** decides the disposition — PDF and images are
  always `inline` (for the file viewer panel, §13.22), a **DOCX (stored before v1.22) is always an attachment**; `?inline=true` is still
  accepted (old links) but has no effect. `Content-Disposition` with an ASCII fallback + UTF-8 name (a fully Bangla
  name falls back to `meeting-notice.<ext>`, `fileDisposition()` in `decision-file.ts`), `X-Content-Type-Options: nosniff`,
  `Cache-Control: private, no-store`.
- **Audit:** `MEETING_NOTICE_UPLOADED`, `MEETING_NOTICE_REPLACED` (before/after: name, type, size, hash),
  `MEETING_NOTICE_REMOVED`.
- **API fields:** `hasNotice` and (v1.17) `noticeMime` (the notice's type or null; `notices/notice-mime.ts`, one query
  per list) on meeting summaries, report rows, office report rows and concurrent-meeting refs; `notice`
  (`{ originalName, mime, size, uploadedAt, uploadedBy, canManage }` or null) on `GET /meetings/:id`.
- **UI:** the meeting form field, the row menu item (§13.6, §13.18) and (v1.17) the "সভার নোটিশ" row of the meeting
  detail page with "দেখুন" / "View" (file viewer panel) or, for a DOCX, "ডাউনলোড" / "Download" (§13.22).
- Tests: `decision-file.spec.ts` (v1.22: every DOCX / ZIP refused), `notice-rules.spec.ts`, `notices.service.spec.ts`, `test/notices.e2e-spec.ts`,
  `frontend/tests/unit/row-actions.test.ts`, `frontend/e2e/v113.spec.ts`.

### 6.9 Meeting minutes "সভা কার্যবিবরণী" (v1.11 as "সভা সিদ্ধান্ত", renamed v1.13; owner decisions 2026-11-17 / 2026-11-19)
The minutes (signed resolutions) of a meeting are uploaded as files. v1.13: every user-visible text says
"সভা কার্যবিবরণী" / "Meeting minutes"; code names and routes keep "decision". Module `modules/decisions/`:
pure rules in `decision-rules.ts` and `decision-file.ts` (unit-tested), `decisions.service.ts`,
`decision-storage.service.ts`.
- **Status (derived, never stored):** **Complete** = at least one file; **Pending** = the meeting has started (or
  is completed), is not cancelled, has no file **and minutes are required**; cancelled meetings and meetings that
  have not started have **no** decision status (null). Deleting the last file makes it Pending again (or, when minutes
  are not required, no status). `MeetingSummaryDto` carries `decisionFileCount`, `decisionStatus` and (v1.19)
  `minutesRequired`; report rows carry `decisionFileCount`.
- **Minutes required yes / no (v1.19, owner decision 2026-11-23).** Column `meetings.minutesRequired` (boolean,
  NOT NULL, default true; migration `MeetingMinutesRequired1795400000000`, every existing meeting true). Set in the
  meeting create / edit form (§13.6) and in `CreateMeetingDto` / `UpdateMeetingDto` (optional boolean, default true;
  400 `MINUTES_REQUIRED_BOOLEAN`; not part of `CheckConflictsDto`); whoever may edit the meeting (organizer, internal
  chair, admin; while scheduled and not ended) may change it; the value is in the `MEETING_CREATE` / `MEETING_UPDATE`
  audit snapshots. Rules:
  - `true`: exactly as above (Pending until at least one file, then Complete).
  - `false` and no file: **no status** — not in the Pending tab, not in the sidebar Pending count (`GET /decisions/summary`),
    not in the "আমি সদস্য" list, and not in Complete either.
  - `false` and at least one file: **Complete** (in the Complete tab and count).
  - Uploading stays allowed with the same permissions and time rules; the row menu still offers
    "কার্যবিবরণী আপলোড" (no files) and "কার্যবিবরণী দেখুন" (files) — it goes by the file count (`lib/row-actions.ts`).
  - The meeting detail page shows, when `false` and no file, the muted line "এই সভার কার্যবিবরণী প্রয়োজন নেই।" /
    "Minutes are not required for this meeting." in the minutes area (only for those who may see the minutes); the
    `/meetings/:id/decision` page shows the same text instead of a status once the meeting has started.
- **Storage:** table `meeting_decision_files` (§7) + the bytes on disk under **`DECISION_UPLOAD_DIR`** (default
  `./storage/uploads`, git-ignored), a folder per meeting, random names (`<uuid>.pdf|.docx|.jpg|.png`), folders 0700, files
  0600. A separate variable from `UPLOAD_DIR` (owner decision 2026-11-17), because `UPLOAD_DIR` is served
  statically at `/uploads` for profile photos; decision files are **never** served statically and the API refuses to
  start when one folder lies inside the other. A hard delete of a meeting removes its folder.
- **Files:** PDF, JPEG and PNG only (v1.22: no new DOCX, §6.8 — old DOCX minutes stay downloadable), decided by the **bytes** (magic bytes; a PDF must also end with `%%EOF`;
  images must decode as the same format), never by the extension or the client's type. At most **5 MB** per file (v1.22; 10 MB before)
  and **10 files** per meeting; **exactly one file per upload request** (v1.22.1, owner decision 2026-11-29: like the
  web UI; more → 400 `DECISION_ONE_FILE_PER_REQUEST`). Images are re-encoded without metadata (EXIF/GPS removed, orientation applied).
  The original name is sanitized (last path segment, no control / bidi / reserved characters, max 150 + extension of
  the detected type); SHA-256 is stored. Uploads are rate-limited (30 requests per user per hour). Refusals have a
  clear message in the request language (`DECISION_*` codes, e.g. a fake PDF or a DOCX → 400 `DECISION_FILE_BAD_TYPE`).
- **Permissions:** upload, view and download — the organizer, the internal chair and the members (officers);
  admins may view and download but **not upload**; guests have no login. Anyone else **403**; unknown meeting 404.
  Upload only **after the start time** (409 `DECISION_NOT_STARTED`) and never for cancelled meetings (409
  `DECISION_CANCELLED`). **Delete:** the uploader, the organizer or the chair (others 403).
- **Download:** through the authenticated endpoint only, `Content-Disposition` with an ASCII fallback and the UTF-8
  name (fully Bangla name → `meeting-minutes.<ext>`, v1.17), `X-Content-Type-Options: nosniff`, `Cache-Control: private,
  no-store`. v1.17: PDF and images are always `inline` (shown in the file viewer panel, §13.22), an old DOCX is always an
  attachment (v1.13); `?inline=true` is accepted but no longer needed.
- **Audit:** `MEETING_DECISION_UPLOADED` (per file: name, type, size, hash) and `MEETING_DECISION_DELETED`.
- **Notification:** after an upload the organizer and the chair (never the uploader) get a **bell** notice (no mail,
  `MEETING_DECISION_UPLOADED`): title `সভা কার্যবিবরণী: [শিরোনাম]`, body `"[শিরোনাম]" সভার কার্যবিবরণী আপলোড করা হয়েছে।`
  (v1.13; older notices keep their stored text), linking to the minutes page.
- Tests: `decision-file.spec.ts`, `decision-rules.spec.ts`, `decisions.service.spec.ts`, `test/decisions.e2e-spec.ts`,
  `frontend/e2e/v111.spec.ts`; v1.19: `decision-rules.spec.ts`, `meeting-input.dto.spec.ts`, `test/decisions.e2e-spec.ts`,
  `frontend/tests/unit/{row-actions,required-fields,messages}.test.ts`, `frontend/e2e/v119.spec.ts`.

### 6.10 Office report "অফিস রিপোর্ট" (v1.15, owner decision 2026-11-20)
One page and one route (`/office-report`) for everyone who may see it; layout as `docs/samples/office-report/`
(`office-report-1-admin.png`, `-2-sochib-dg.png`, `-3-porichalok.png`; fictional data, the yellow "নমুনা" label and the
"লগইন: …" header text are only for the samples). Backend: `modules/office-scope/` (scope rules + service),
`reports/office-report.service.ts`, `office-report-math.ts` (pure, unit-tested), `pdf/office-report-template.ts`.
- **Scope** `designations.officeReportScope` NONE | WING | OFFICE (migration `DesignationOfficeReportScope1795100000000`,
  default NONE), edited on Admin → "পদবি ও অগ্রাধিকার" as "অফিস রিপোর্ট: নেই / নিজ উইং / পুরো অফিস". Backfill: সচিব and
  মহাপরিচালক → OFFICE, পরিচালক → WING (dev database 2026-11-20: exactly these three); the seed sets the same on create only.
  - ADMIN and SUPER_ADMIN always have OFFICE.
  - Additional charges (v1.16, structured, §6.2): each charge counts with ITS designation's scope; the viewer gets the
    highest of their designation and these (`office-scope.rules.ts`; rows that need review count for nothing). The
    v1.15 guessing from the start of the charge text is gone.
  - WING uses the viewer's own wing and (v1.16) the wing of every additional charge whose designation has WING scope
    (`scopeWingIds`: own wing first). The report shows one of them at a time (the first by default); any other wing,
    organizer wing or officer → 403. A WING viewer with none of these gets 403 `OFFICE_REPORT_NO_WING` and the page
    shows "আপনার প্রোফাইলে কোনো উইং নেই, তাই অফিস রিপোর্ট দেখানো যাবে না।…" instead of data.
  - `/auth/me` returns `officeReportScope` (menu) and `officeReportWings` (v1.16, the WING list); the report returns
    `scopeWings`.
- **Server checks** (every endpoint the page uses): NONE → 403 `OFFICE_REPORT_FORBIDDEN` "অফিস রিপোর্ট দেখার অনুমতি আপনার নেই।"
  on `/reports/office` and `/reports/office/pdf`; a WING viewer asking for another wing, another wing's officer or another
  organizer wing → 403 `OFFICE_REPORT_OUT_OF_SCOPE`. Report viewers get **read-only** access to meetings in their scope:
  meeting detail (`GET /meetings/:id`), notice download, minutes view / download (never upload, edit, cancel or delete).
  OFFICE: every meeting. WING: meetings organized by an officer of one of their wings (own + charge wings, v1.16), or
  with any officer of those wings among its people (= every meeting their report can list). Others keep 404 (detail) / 403 (notice, minutes).
- **Data** (`GET /reports/office`, period or `from`/`to`, §6.6): meetings STARTING in the range —
  OFFICE: all, or those organized by the chosen wing's officers; WING: those organized by their wing's officers;
  with an officer selected (`officerId`): that officer's meetings in every role and every wing.
  - Cards: মোট সভা (all statuses, cancelled too), চলমান, সম্পন্ন, বাতিল, মোট ঘণ্টা (cancelled excluded).
  - "উইংভিত্তিক তালিকা" (OFFICE only; `wings: null` when a wing or an officer is selected): by the ORGANIZER's wing —
    উইং, মোট সভা, সম্পন্ন, বাতিল, মোট ঘণ্টা; most meetings first.
  - "শীর্ষ ৫ অংশগ্রহণকারী": officers by meetings in ANY role (organizer, internal chair, member), cancelled excluded; WING
    (or a chosen wing): only that wing's officers. "সবচেয়ে ব্যস্ত ৫ দিন": the old rule, in scope.
  - "সভার তালিকা": filters `status`, `organizerWingId` (OFFICE only), `chair` ("user:<id>" / "guest:<name>" from
    `filterOptions.chairs`), `role` (only with an officer); paginated; rows carry the viewer's `myRole` and the selected
    officer's `officerRole`.
- **PDF** `GET /reports/office/pdf` (same query incl. `page` / `limit`): always Bangla, NikoshBAN + Tinos, Bangla digits,
  A4 landscape, footer "১/২". Centered green title "বাংলাদেশ পরিসংখ্যান ব্যুরো — অফিস রিপোর্ট", then label : value lines —
  কর্মকর্তা ("জনাব " + the downloader), পদবি (+ " মহোদয়" for priority 1–3), সময়কাল, উইং (the selected wing or "সকল উইং"),
  কর্মকর্তা ফিল্টার (only with an officer: "জনাব নাম, পদবি · উইং"), প্রস্তুতের সময় — and a green rule. Body: the 5 cards, the
  FULL wing list (when shown), top 5 + busiest 5 side by side, and EXACTLY the meeting rows on screen (same filters,
  same page; a new PDF page only when they do not fit). No sidebar, buttons, filters or "⋮"; "জনাব" before person names
  (never doubled), no "মহোদয়" in tables. The server recomputes everything (never client HTML) and checks the scope.
  File `office-report-<period key>.pdf`. Audit `OFFICE_REPORT_EXPORTED` (period, range, filters, page, row count).
- Tests: `office-scope.rules.spec.ts`, `office-report-math.spec.ts`, `pdf/office-report-template.spec.ts`,
  `test/office-report.e2e-spec.ts`, `test/reports-admin.e2e-spec.ts`; frontend `tests/unit/office-nav.test.ts`,
  `row-actions.test.ts`, `e2e/office-report.spec.ts`, `e2e/no-icons.spec.ts`.

### 6.11 Other attachments "অন্যান্য সংযুক্তি" (v1.17 part 2, owner decision 2026-11-23)
Besides the notice, the organizer can add up to five more files to a meeting, each with a label. Module
`modules/attachments/`: pure rules in `attachment-rules.ts`, `attachments.service.ts`, `attachments.controller.ts`.
- **Table** `meeting_attachments` (§7, migration `MeetingAttachments1795300000000`): `meetingId` (CASCADE, indexed), `name`
  (the label "ফাইলের নাম" / "File name": required, trimmed, inner whitespace collapsed, `normalizeBangla`, max 150),
  `originalName` (sanitized), `storedName` (random), `mime`, `size`, `sha256`, `uploadedById` (RESTRICT), timestamps.
- **Storage:** `DECISION_UPLOAD_DIR/attachments/<meetingId>/<random uuid>.<ext>` (folders 0700, files 0600), never served
  statically; a hard delete of the meeting removes the folder.
- **Files:** exactly the notice rules (§6.8, v1.22): PDF, JPEG / PNG only (re-encoded without EXIF), decided by the bytes;
  max **5 MB** each; at most **5 per meeting** (the 6th → 409 `ATTACHMENT_TOO_MANY`
  "সর্বোচ্চ ৫টি সংযুক্তি যোগ করা যায়।", counted under a lock of the meeting row). Same upload rate limit (30 per user per hour).
- **Permissions:** add and remove — **only the organizer** (not the chair, not admins unless they organize it): 403
  `ATTACHMENT_CHANGE_FORBIDDEN`; never on a **cancelled** meeting: 409 `ATTACHMENT_CANCELLED`. List and download — the same
  people as the notice (its people, admins, office report viewers in scope; others 403 `ATTACHMENT_FORBIDDEN`, unknown
  meeting 404), also for cancelled meetings. Unknown attachment → 404 `ATTACHMENT_NOT_FOUND`.
- **Download:** `GET /meetings/:id/attachments/:attachmentId` — PDF / images `inline`, an old DOCX (before v1.22) always an `attachment`
  (`fileDisposition()`, fallback name `meeting-attachment.<ext>`), `nosniff`, `Cache-Control: private, no-store`.
- **Audit:** `MEETING_ATTACHMENT_ADDED` (after: label, file name, type, size, hash) and `MEETING_ATTACHMENT_REMOVED` (before).
- **UI:** the form section below the notice field (§13.6) and the list on the meeting detail page (§13.22). Not in the
  "⋮" row menu.
- Tests: `attachment-rules.spec.ts`, `attachments.service.spec.ts`, `test/attachments.e2e-spec.ts`; frontend
  `tests/unit/attachments.test.ts`, `e2e/v117-attachments.spec.ts`.

### 6.12 Fill the meeting form from the notice (v1.21 parts 1–3, owner request 2026-11-25)
The organizer uploads the notice to the **create or edit form**; the backend reads it and returns the form fields and
the matched officers. Part 1 = backend with the local OCR, part 2 = the AI extractor + the admin switch (§6.13), part 3 =
the form UI. Module `modules/notice-extract/`.
- **Endpoint:** `POST /meetings/notice-extract` (multipart `file`) → 200 with the result. Used before the meeting exists.
  Every officer and admin, **not SUPER_ADMIN** (403, the "cannot organize" message). **Nothing is stored:** the file is
  checked and read in memory (multer memory storage, no temp file), dropped after the request; no meeting is created.
- **Files:** exactly the notice upload rules (§6.8, `processDecisionFile`, v1.22): PDF, JPEG / PNG only (re-encoded without
  EXIF), decided by the bytes, max **5 MB**. No DOCX (v1.22: the DOCX text reader `mammoth` was removed).
- **Rate limit:** 20 per user per day (`@Throttle`, in-memory throttler store: a restart resets it).
- **Audit:** `NOTICE_EXTRACTED` — `after: { method, success, durationMs }` only; never the text, the fields or the
  file name. When the setting is AI (part 2) also `configuredMethod, fallback, cached, aiLatencyMs, inputTokens,
  outputTokens, aiError` (error class only). Logs only carry the error type / these counts.
- **Pluggable extraction:** `extractors/notice-extractor.ts` (interface). `OcrExtractor` (method `OCR`) and `AiExtractor`
  (method `AI`, part 2); `extractors/notice-reader.ts` picks one per request from the admin setting
  `noticeExtractionMethod` (§6.13). Officer matching is never part of an extractor: it always runs on our server, the
  officer list is never sent anywhere.
- **AI extractor** (v1.21 part 2, `extractors/ai-extractor.ts`, `ai/`): official SDK `@anthropic-ai/sdk`, model
  `NOTICE_AI_MODEL` (default `claude-haiku-5-5`), timeout `NOTICE_AI_TIMEOUT_MS` (default 30 000 ms), no SDK retries, SDK
  logging off. Sends **only the notice** (`ai/ai-input.ts`): PDF as a document block; JPEG / PNG downscaled so the long side
  is ≤ 1600 px (JPEG). The system prompt (`ai/notice-ai-schema.ts`) describes the one fixed
  format with the same fields and rules as the parser (header, memo number, top-right date, signature block and
  everything from "অনুলিপি" ignored; the same time rules) and asks for strict JSON through structured output: `title, date,
  startTime, endTime, startTimeAssumedAfternoon, venue, agenda, chairText, distribution[{ name, designation, wingOrOffice,
  isGroup }]`, null where not found (no guessing). The reply is validated with zod (`ai/ai-reply.ts`); a date / time in the
  wrong format becomes null; `endTime` is always recomputed (start + 45 min); the same `*_NOT_FOUND` warnings as the parser.
  Distribution lines are rebuilt as "name, designation, wing" and go through the **same officer matching**.
  - **Fallback:** any AI error (no key, timeout, network, rate or spend limit, refusal / cut-off reply, invalid JSON or
    shape) → the local OCR at once; the response then has `method: "OCR"` and the first warning `AI_FALLBACK`
    "AI ব্যবহার করা যায়নি, নিজস্ব OCR দিয়ে পড়া হয়েছে।".
  - **Cost:** in-memory LRU cache by model + sha256 of the file (`ai/extraction-cache.ts`, 1 hour, 100 entries, lost on
    restart): the same file is never sent twice. The 20/day per-user limit applies to both methods.
  - **Privacy:** with AI on, the notice content goes to Anthropic (SECURITY.md); the admin needs office approval. The key is
    only in `.env`.
- **Text (OcrExtractor):** PDF → the text layer (`pdfjs-dist`); when it has too little real
  Bangla Unicode (`text-quality.ts`: < 80 Bangla letters, < 40 % Bangla among letters, or no "সভা" — image-only scans,
  Bijoy/SutonnyMJ text) pages 1–3 are OCR'd (v1.27 part B: was 1–2; **time guard**: no new page once the
  extraction has used 100 s, counted from the request's start so a failed AI attempt counts too (`OCR_TIME_BUDGET_MS`,
  `ocr-extractor.ts`); the first page is always read; skipped pages → warning `OCR_PAGES_SKIPPED` "সময়সীমার কারণে
  নোটিশের পরের পৃষ্ঠা পড়া হয়নি; বাকি তথ্য হাতে পূরণ করুন।" and a log line with counts only — worst case ~100 s + one
  page ≤ 60 s, under the 180 s proxy timeout): the page's largest embedded image (≥ 0.5 MP, from the operator list,
  decoded by pdfjs, PNG via sharp — CamScanner PDFs) or, only when there is none, the page rendered with
  `@napi-rs/canvas` (2000 px wide). JPEG / PNG → OCR directly.
- **OCR** (`ocr/ocr-engine.service.ts`): `tesseract.js` worker, languages `ben+eng`, OEM 1 (LSTM), PSM 4 (single column),
  traineddata `4.0.0_best_int` from `backend/assets/tessdata/` (`langPath`, `cacheMethod: 'none'`; no network, no cache
  files). Like the PDF browser: created lazily, reused, one job at a time, **terminated after 2 minutes idle** and on
  shutdown; **60 s per page** (then the worker is killed and the page reported in `warnings`). Images are prepared with
  sharp (grayscale, 1600–2480 px wide, normalised). Memory: ~150–250 MB while reading, nothing when idle.
- **OCR fixes** (`parse/ocr-fixes.ts`): `normalizeBangla` (§13.13) + a small whole-word dictionary of misreads seen in real
  notices ("আগারগীও" → "আগারগাঁও", "মহদয়" → "মহোদয়", "যেগাসচিব" → "যুগ্মসচিব", "এনালিন্ট" → "এনালিস্ট", …).
- **Parser** (`parse/notice-parser.ts`, pure, ONE fixed format): everything from "অনুলিপি" on is cut; labels are read only
  below the "সভার নোটিশ" heading (the header, memo number "নং-…" and top-right date are ignored); labels allow extra spaces
  and ":" / "ঃ". Title = the paragraph after the heading up to "একটি সভা…", without a leading
  "… কর্তৃক বাস্তবায়নাধীন" (e.g. "বাংলাদেশ পরিসংখ্যান ব্যুরো (বিবিএস) কর্তৃক বাস্তবায়নাধীন") and without "একটি".
  "সভাপতি" → raw text. "তারিখ ও সময়" (or separate "তারিখ" / "সময়") → date + start; end = start + 45 min (§13.6).
  "স্থান" → venue. "আলোচ্যসূচি" → agenda, one line per "ক) খ)" item, up to the body paragraph "২।". "বিতরণ" → the numbered
  lines up to "অনুলিপি"; wrapped lines joined; signature/contact lines skipped; notes in parentheses
  ("(বিশেষ আমন্ত্রণে)", "(জ্যেষ্ঠতার ক্রমানুসারে নয়)") and the final "।" removed. Each line → name (after
  "জনাব" / "জনাবা" / "বেগম" / "ড." …, or starting with "মোঃ"; initials written with commas such as "এইচ, এম," stay in the
  name), designation, wing / office (BBS address parts are never the wing). "কর্মকর্তা (সকল)", "সকল কর্মকর্তা" … = group.
  A field not found is **null** with a warning — never guessed.
- **Time** (`parse/notice-time.ts`): Bangla digits and months (also numeric day-first dates). সকাল / পূর্বাহ্ন = as written;
  দুপুর: 12 stays, 1–6 → +12; বেলা: 12 stays, 1–7 → +12, 8–11 as written (বেলা ১২.০০ = 12:00, বেলা ২.০০ = 14:00);
  বিকাল / বিকেল / অপরাহ্ন / সন্ধ্যা → +12 (বিকাল ৩.৩০ = 15:30); রাত: 6–11 → +12, 12 → 00. No word: 1–7 → afternoon with
  the warning `TIME_ASSUMED_AFTERNOON`, otherwise as written. All in Asia/Dhaka.
- **Officer matching** (`match/officer-matcher.ts`, pure): active officers only, never SUPER_ADMIN (the query). Normalization:
  honorifics removed; "মোঃ" / "মো:" / "মুঃ" / "মোহাম্মদ" / "মুহাম্মদ" are one token and ignored; normalizeBangla + OCR fixes;
  punctuation → space; "উপ পরিচালক" = "উপপরিচালক". Names are compared against the **whole line** (its first tokens, window
  of the name length ± 1, joined without spaces), never comma-split parts — "এইচ, এম, ফিরোজ" = "এইচ.এম. ফিরোজ" =
  "এইচএম ফিরোজ". Score = Levenshtein similarity + 0.10 designation match (main or structured additional charge, §6.2) +
  0.05 wing match. Designations / wings are found as whole token sequences; a name inside a longer found one is ignored
  ("পরিচালক" in "প্রকল্প পরিচালক"). **v1.24.1: a designation counts only as the WHOLE title** (see "Whole titles" below).
  - **sure:** best name ≥ 0.90 (or ≥ 0.80 with a designation match) and ≥ 0.08 ahead of the second;
  - **maybe:** up to 3 candidates with name ≥ 0.60;
  - **unmatched:** `group`, `not-found`, or `ambiguous`, with the raw text and the parsed name / designation / wing
    ("add as guest").
  - A line **without a name** ("প্রকল্প পরিচালক, SCEM প্রকল্প") is matched by designation (+ wing when the line names a
    known one) only when **exactly one** officer fits; otherwise unmatched.
  - The same officer "sure" on two lines is kept once (warning `DUPLICATE_OFFICER`).
  - **Chair:** the same matching on the "সভাপতি" text → `sure` / `maybe` / `unmatched` (unmatched may become a guest chair).
- **Response:** `{ method, fields: { title, date, startTime, endTime, venue, agenda }, chair, participants: { sure, maybe,
  unmatched, guestSure (v1.24) }, warnings: [{ code, message }] }` (v1.24: `maybe[].guestCandidates`; guest matching
  after the officers, §6.15) (`method`: `OCR` or `AI`, the one that actually read the notice;
  `dto/notice-extract.dto.ts`; warning messages in Bangla,
  `parse/notice-warnings.ts`). A file that cannot be read at all → 422 `NOTICE_EXTRACT_FAILED`.
- **Time and memory notes:** a text-layer PDF takes well under a second; a scanned page about 5–20 s on a laptop
  (first job + ~2 s to load the language data). nginx gives this route `proxy_read_timeout 180s` (README §4.7).
- Tests (unit): `notice-parser.spec.ts` (the real notice's OCR text, anonymized), `notice-time.spec.ts`,
  `ocr-fixes.spec.ts`, `officer-matcher.spec.ts` (sure / maybe / unmatched / group / comma name / no-name lines / chair /
  duplicates), `text-quality.spec.ts`, `ocr-engine.service.spec.ts` (lazy, reuse, idle, 60 s timeout, shutdown).
  Part 2 (SDK mocked): `ai-extractor.spec.ts` (success, invalid JSON / wrong shape / refusal throw, no key, cache hit, failed
  reply not cached), `notice-reader.spec.ts` (OCR setting, AI success, fallback on invalid JSON / timeout / no key / rate
  limit), `ai-reply.spec.ts`, `extraction-cache.spec.ts`, `settings.service.spec.ts` (default OCR, no key → AI unavailable).
  Part 3 (frontend): `tests/unit/notice-fill.test.ts` (response → form state), `e2e/v121-notice-fill.spec.ts` (endpoint
  mocked: notice field on top, fill, markers, sure / maybe / unmatched, confirm, cancel, 429 / 422).
- **UI** (v1.21 part 3): the form part in §13.6 ("Fill from the notice").
- **v1.24 part 4 — matching by designation and wing (owner request 2026-12-02).** Reference notice:
  `docs/samples/v1.24/notice-computer-wing.pdf`; its OCR text is saved once as `notice-computer-wing.ocr.txt` next to it, so
  tests never run OCR. OCR and AI modes alike (the AI schema gained `isArrangement` per line, `signatory`, `headCount`; for
  a group the AI keeps its designation and wing).
  - **Format:** also the heading "সভার বিজ্ঞপ্তি" and the labels with a "সভার" prefix ("সভার সভাপতি", "সভার তারিখ",
    "সভার সময়", "সভার স্থান", "আলোচ্য সূচি"); the copy section starts at "অনুলিপি" or a heading ending with it ("সদয়
    অবগতির জন্য অনুলিপি:") and is ignored completely (nobody added or suggested). OCR repairs: "8০" → "৪০", list numbers
    "ob |" → "০৮।", "০৩ |" → "০৩।", a few misread words (`ocr-fixes.ts`).
  - **"<designation>, <wing>" without a name:** exactly one active officer with that designation in that wing (additional
    charges included) → **sure**, added automatically; several → **possible matches**, one button each (max 10); none →
    the guest directory (§6.15), then "অতিথি হিসেবে যোগ করুন" (the name = the notice text as written). A line naming
    another wing is searched in THAT wing.
  - **Group lines** — "<designation> (সকল)", "সকল <designation>" (no wing = the whole office), "<designation>গণ",
    "<wing>-এর সকল কর্মকর্তা" (every officer of the wing), "… সকল <designation>": `participants.groups[]` with
    `designationRef`, `wingRef` and `members` (`resolveGroup()`). The form shows a **GROUP card** "<wing>-এর সকল
    <designation> (N জন)" with "সবাইকে যোগ করুন (N জন)" — **never added automatically**; the button opens a dialog with every
    name ticked, people can be unticked; the organizer, the president and anyone already added are left out
    (`groupCandidates()`). A group whose designation / wing is unknown stays unmatched.
  - **Chair:** "সভাপতি: <designation>, <wing>" without a name is matched the same way (sure → set automatically).
  - **Signatory** (the "(name)" line of the signature block + designation): matched like the chair, response `signatory`;
    a sure match is **added as a member** (tag "স্বাক্ষরকারী"). The organizer never changes: it is always the logged-in user
    (a signatory who is the organizer adds nothing).
  - **Arrangement lines** (আপ্যায়ন, ব্যবস্থা গ্রহণ, আয়ন ব্যয়ন কর্মকর্তা …): `maybe[].arrangement = true`, a suggestion only
    (tag "শুধু ব্যবস্থার জন্য"), never added automatically.
  - **Head count** ("৪০ জনের"): response `headCount`; above the review "নোটিশ অনুযায়ী প্রায় ৪০ জন · যোগ হয়েছে N জন" (N = the
    organizer + participants + guests in the form).
  - **Normalization** (`officer-matcher.ts`): address tails ignored (whole-token matching), Bangla digits = ASCII digits,
    spelling variants (সহকারি = সহকারী, এ্যানালিস্ট = এনালিস্ট), possessive endings ("উইংয়ের", "উইং-এর" = "উইং"), English
    names ("Computer Wing"), **wing aliases** and the nukta rules; a designation misread by OCR is found by similarity
    (≥ 0.85).
  - **Whole titles (v1.24.1, owner decision 2026-12-02: a project director is a DIFFERENT person from the wing's
    director).** A designation is matched only as the whole title, never as a shorter word inside a longer one, also when
    the longer title is not in the designations list: প্রকল্প পরিচালক, উপ-প্রকল্প পরিচালক, সহকারী পরিচালক, উপপরিচালক,
    যুগ্মপরিচালক, অতিরিক্ত মহাপরিচালক, মহাপরিচালক and পরিচালক are eight different titles (the same for every designation
    with a prefix: সিনিয়র / সহকারী / উপ / অতিরিক্ত / যুগ্ম …). Rule (`TITLE_PREFIXES` in `officer-matcher.ts`): a designation
    found right after a title prefix word (প্রকল্প, সহকারী, সিনিয়র, জুনিয়র, অতিরিক্ত, প্রধান, সহযোগী, উপ / যুগ্ম / মহা
    joined to the next word, and the English Project / Assistant / Senior / Junior / Additional / Deputy / Joint / Chief /
    Associate) in the **same comma part** does not count ("জিআইএস প্রকল্প, পরিচালক" still is পরিচালক). Applies to lines
    without a name, the chair, the signatory, the designation boost of name lines and group lines. Spelling variants stay
    the same title: উপ-পরিচালক = উপ পরিচালক = উপপরিচালক, সহকারি = সহকারী, extra spaces and hyphens.
    - **A title that is no designation** (line without a name): first the officers' **additional charges** — every charge
      note (§6.2; also charges that still need review and have no designation) that holds the title as a whole title and
      in which at least 80 % of the other words are in the line (small words and the status words চলতি / দায়িত্ব /
      অতিরিক্ত / বিকল্প / ভারপ্রাপ্ত not counted), so "প্রকল্প পরিচালক, জিআইএস ও জিওকোড প্রকল্প" fits only that project's
      director: one officer → **sure**, several → possible matches, none → the guest directory (§6.15), then "অতিথি হিসেবে
      যোগ করুন" with the notice text as the guest name. The notes are used only for matching, never sent.
    - Tests: `match/designation-whole-title.spec.ts` (every compound title above distinct, spelling variants, the comma
      part rule, group lines, charge notes), `notice-v124.spec.ts` (line 06 is not the Computer wing director; with that
      project's charge note it is that officer).
  - **Wing aliases** ("অন্য নাম"): table `wing_aliases` (migration `WingAliases1795800000000`); `PUT /wings/:id/aliases`
    (ADMIN, replaces the list, one name belongs to one wing → 409, audited `WING_UPDATE`); `GET /wings` returns `aliases`; the
    wings admin page has an "অন্য নাম" button per wing.
  - Tests: `match/notice-v124.spec.ts` (the fixture: chair = the Computer wing director, line 03 sure, lines 01 02 05 07 08 09
    group cards with counts, line 06 not the director (v1.24.1), line 10 a suggestion, the copy lines ignored, the
    signatory, the head count 40; every group
    pattern and normalization), `officer-matcher.spec.ts`, `ai-reply.spec.ts`, `test/notice-extract-v124.e2e-spec.ts`,
    frontend `notice-fill.test.ts`, `notice-review.test.ts`, `e2e/v124-notice-groups.spec.ts`.

### 6.13 App settings "সেটিংস" (v1.21 part 2, owner request 2026-11-25)
- Table `app_settings` (key-value, §7), module `modules/settings/`. A missing row = the default.
- Only key now: **`noticeExtractionMethod`** = `OCR` (default) | `AI` — how §6.12 reads a notice.
- `GET /admin/settings` → `{ noticeExtractionMethod, aiAvailable }` (`aiAvailable` = `ANTHROPIC_API_KEY` is set; the key is
  never returned). `PATCH /admin/settings` `{ noticeExtractionMethod }`; `AI` without a key → 400 "API key সেট করা নেই।".
  ADMIN / SUPER_ADMIN only. Read on every extraction (a change applies at once).
- Audit `SETTING_CHANGED`: `before / after: { key, value }` (only when the value changes).
- UI: admin menu item "সেটিংস" / "Settings" → `/admin/settings`: radio group "নোটিশ পড়ার পদ্ধতি" with
  "নিজস্ব OCR (ফ্রি, অফিসের বাইরে যায় না)" and "AI (আরও নির্ভুল)" + "Save". The AI option is disabled with the note
  "API key সেট করা নেই।" while no key is set.
- v1.23 part 1: three more keys for the storage limit (§6.14): `storageLimitGb`, `storageWarningPercent`,
  `storageCleanupEnabled`, plus two internal dates (`storageWarningSentOn`, `storageOverLimitSentOn`, not editable,
  not audited). `GET /admin/settings` returns the three settings too; every `PATCH /admin/settings` field is now
  optional (an empty body → 400 `SETTINGS_NOTHING_TO_CHANGE`); each changed key is one `SETTING_CHANGED` entry.

### 6.14 Storage limit "ফাইল সংরক্ষণ" with automatic cleanup (v1.23 part 1, owner request 2026-12-01)
A limit for the disk space of **meeting files**: the notice (§6.8), the other attachments (§6.11) and the minutes (§6.9).
**Profile photos are not counted and never removed.** Module `modules/storage/`: pure rules in `storage-rules.ts`,
`storage.service.ts` (usage, preview, jobs), `storage.controller.ts`, `file-removed.ts` (the 410 helper).
- **Settings** (`app_settings`, §6.13; ADMIN / SUPER_ADMIN on `/admin/settings`): `storageLimitGb` whole number 1–10000,
  default **100** (1 GB = 1024³ bytes; 400 `SETTINGS_STORAGE_LIMIT_INVALID`); `storageWarningPercent` whole percent 1–100,
  default **80** (400 `SETTINGS_STORAGE_WARNING_INVALID`); `storageCleanupEnabled` boolean, default **on**
  (400 `SETTINGS_STORAGE_CLEANUP_INVALID`). A missing or broken stored value = the default.
- **Soft delete** (migration `FileSoftDelete1795600000000`): `deletedAt` (timestamptz, null) and `deletedReason`
  (varchar 30, null; `STORAGE_LIMIT`) on `meeting_notice_files`, `meeting_attachments`, `meeting_decision_files`. The row
  stays; only the bytes on disk are removed.
- **Used space** = sum of `size` of the rows with `deletedAt` IS NULL in the three tables.
- **Nightly job** 02:00 Asia/Dhaka (`@nestjs/schedule`, off when `SCHEDULER_ENABLED=false`): never two runs at once
  (`ScheduledJob` in the process + a PostgreSQL advisory lock across processes). When used > limit **and** cleanup is
  on: the **oldest uploaded** files first (`createdAt`, ties by id), **only of meetings with status COMPLETED or
  CANCELLED — never of SCHEDULED ("চলমান") meetings**, one by one until used <= limit. Per file: the bytes are removed
  from disk first (only a path inside `DECISION_UPLOAD_DIR` built from the meeting uuid and the random stored name —
  anything else is skipped and logged; a file already missing on disk is not an error), then `deletedAt` /
  `deletedReason = STORAGE_LIMIT` are set (only when still null). A disk error skips the file (retried next night).
- **Audit:** `STORAGE_FILE_REMOVED` per file (entity = the meeting; before: `fileId`, `kind` NOTICE | ATTACHMENT |
  MINUTES, `size`, `uploadedAt`, `missingOnDisk`) and one `STORAGE_CLEANUP_RUN` summary per run that had to clean
  (after: `count`, `bytesFreed`, `usedBefore`, `usedAfter`, `limitBytes`, `stillOverLimit`). Actor = system (null).
- **Still over the limit** after the run (everything left belongs to scheduled meetings): bell + mail
  `STORAGE_OVER_LIMIT` to every active ADMIN / SUPER_ADMIN, at most once per Dhaka day.
- **Warning:** checked every hour (minute 30) and after the nightly run: used >= `storageWarningPercent` % of the limit →
  bell + mail `STORAGE_WARNING` to every active ADMIN / SUPER_ADMIN, **at most once per Dhaka day** (internal key
  `storageWarningSentOn`). Texts always Bangla with Bangla digits, link `/admin/settings`.
- **Uploads are never blocked by the limit.** The per-meeting limits (5 attachments, 10 minutes files) count only
  stored files.
- **Removed files in the API:** `removed: true` on the notice (`GET /meetings/:id` → `notice`), on each attachment and on
  each minutes file; `noticeRemoved` and `decisionFilesRemoved` (every minutes file removed) on meeting summaries,
  report rows, office report rows (`noticeRemoved` also on concurrent-meeting refs). The downloads
  (`GET /meetings/:id/notice`, `/attachments/:attachmentId`, `/decision/files/:fileId`) answer **410 Gone**
  `FILE_REMOVED_FOR_STORAGE` "জায়গা খালি করতে ফাইলটি মুছে ফেলা হয়েছে।" / "This file was removed to free up storage."
  A removed minutes file still makes the minutes **Complete** (§6.9). Organizer / uploader may still delete the row
  (and the notice may be replaced) as before.
- **Endpoints:** `GET /admin/settings/storage` → `{ usedBytes, limitBytes, fileCount, usedPercent, warningPercent,
  cleanupEnabled }`; `GET /admin/settings/storage/preview` → `{ cleanupEnabled, usedBytes, limitBytes, fileCount, bytes,
  usedAfterBytes, stillOverLimit }` — what the next run WOULD remove (cleanup off → 0), nothing is deleted. ADMIN only.
- **UI:** `/admin/settings` section "ফাইল সংরক্ষণ" / "File storage": used / limit in GB (Bangla digits in bn,
  `formatGb` in `lib/format.ts`), percent, file count, a simple bar (green; red above the limit); the three settings
  (number fields accept Bangla digits) + "Save"; "পূর্বরূপ দেখুন" / "Preview" shows the preview as a status line.
  A removed file shows the muted text "জায়গা খালি করতে ফাইলটি মুছে ফেলা হয়েছে।" / "This file was removed to free up
  storage." with **no View / Download button**: meeting detail page (notice, attachments, minutes), the minutes page,
  and the "⋮" row menu (a disabled text item for a removed notice or when every minutes file is removed; removed minutes
  files are left out of the file viewer panel).
- Tests: `storage-rules.spec.ts`, `storage.service.spec.ts`, `decision-storage.service.spec.ts` (path safety),
  `decision-viewable.spec.ts`, `notice-mime.spec.ts`, `settings.service.spec.ts`, `test/storage.e2e-spec.ts`;
  frontend `tests/unit/{row-actions,storage}.test.ts`, `e2e/v123-storage.spec.ts`. The REAL cleanup run (files removed
  from disk, audit, 410, notices once per day, cleanup off, preview = run) is `npm run test:e2e:cleanup`
  (`backend/test/storage-cleanup/`, test-v1.23 part 4): a throwaway PostgreSQL server (`initdb`, own port) and
  temporary upload folders, deleted afterwards; it never touches the dev or the shared test database.

## 7. Data model (TypeORM entities)

All tables have `id` (uuid), `createdAt`, `updatedAt`.

- **designations**: nameBn, nameEn, priority (int), isActive, officeReportScope (`NONE` | `WING` | `OFFICE`, v1.15, §6.10)
- **wings**: nameBn, nameEn, isActive
- **wing_aliases** (v1.24 part 4): wingId (→ wings, CASCADE, indexed), name, nameKey (normalized, unique) — §6.12
- **users**: loginEmail (unique, citext/lowercased), notificationEmail, pendingNotificationEmail,
  notificationEmailTokenHash, notificationEmailTokenExpiresAt, pendingLoginEmail, loginEmailTokenHash,
  loginEmailTokenExpiresAt (v1.26 part C, §6.2), passwordHash, nameBn, nameEn,
  mobile, mobileAlt, officePhone, fax, photoPath, designationId → designations (nullable only for the
  SUPER_ADMIN system account), designationRemark, wingId → wings (nullable),
  organizationBn, organizationEn (e.g. "বাংলাদেশ পরিসংখ্যান ব্যুরো" / "Bangladesh Bureau of Statistics"),
  bcsBatch, role (enum), isActive, mustChangePassword, passwordIsDefault, failedLoginCount, lockedUntil,
  lastLoginAt
- **user_additional_charges**: userId, designationId (→ designations, nullable only while `needsReview`), wingId
  (→ wings, optional), note (max 300; the old text for migrated rows), needsReview (v1.16, §6.2)
- **refresh_tokens**: userId, tokenHash, expiresAt, revokedAt, replacedById, userAgent, ip
- **password_reset_tokens**: userId, tokenHash, purpose (`RESET` | `SET_INITIAL`), expiresAt, usedAt
- **change_requests**: userId, type (`LOGIN_EMAIL` | `DESIGNATION`), newValue (json), status
  (`PENDING` | `APPROVED` | `REJECTED` | `CANCELLED`), reviewedById, reviewedAt, reviewNote
- **meetings**: title, agenda, startAt, endAt, room, onlineLink, organizerId, chairId, priority,
  status, cancelReason, notes, cancelledAt, completedAt, minutesRequired (boolean, default true, v1.19, §6.9)
- **meeting_participants**: meetingId, userId, role (`ORGANIZER` | `CHAIR` | `MEMBER`) — unique (meetingId, userId)
- **meeting_guests** (v1.5): meetingId (→ meetings, CASCADE), name, designation (optional since v1.24), organization
  (v1.24), email (lowercased; optional since v1.24), emailFromDirectory (v1.24), guestContactId (→ guest_contacts, SET NULL,
  v1.24), isChair — unique (meetingId, lower(email)); one guest chair per meeting; never together with `meetings.chairId`
- **guest_contacts** (v1.24, §6.15): name, designation, organization, email (lowercased, unique when present), phone,
  nameKey, organizationKey, createdById (→ users, SET NULL), useCount, lastUsedAt
- **meeting_decision_files** (v1.11): meetingId (→ meetings, CASCADE, indexed), uploadedById (→ users, RESTRICT),
  originalName (sanitized), storedName (random), mime (varchar 100 since v1.13), size, sha256, deletedAt, deletedReason
  (v1.23 soft delete, §6.14) — §6.9
- **meeting_notice_files** (v1.13): meetingId (→ meetings, CASCADE, **unique**), uploadedById (→ users, RESTRICT),
  originalName (sanitized), storedName (random), mime, size, sha256, deletedAt, deletedReason (v1.23) — §6.8
- **meeting_attachments** (v1.17): meetingId (→ meetings, CASCADE, indexed), name (label, max 150), originalName (sanitized),
  storedName (random), mime, size, sha256, uploadedById (→ users, RESTRICT), deletedAt, deletedReason (v1.23) — at most 5
  stored files per meeting, §6.11
- **meeting_conflicts**: higherMeetingId, lowerMeetingId, userId (shared officer), status
  (`PENDING` | `RESOLVED`), resolvedAt
- **notifications**: userId, type, title, body, link, readAt
- **email_outbox**: to, subject, html (nullable, purged after sending), text (plain-text version, purged too),
  status (`PENDING` | `SENT` | `FAILED`), attempts, lastError, nextAttemptAt, sentAt
- **audit_logs**: actorId, action, entityType, entityId, before (json), after (json), ip, createdAt
- **device_tokens** (v1.26, §6.5): userId (→ users, CASCADE, indexed), token (unique, max 512), platform (`android`),
  appVersion (max 40, nullable), lastSeenAt
- **meeting_reminders** (v1.26, §6.5): meetingId (→ meetings, CASCADE), kind (`DAY_BEFORE` | `HOUR_BEFORE`), startAt —
  unique (meetingId, kind, startAt)
- **app_settings** (v1.21 part 2, §6.13): key (unique, max 100), value (max 500), updatedById (→ users, SET NULL) — never secrets;
  v1.23 storage keys (§6.14)

Indexes: meetings(startAt, endAt, status); meeting_participants(userId); notifications(userId, readAt).

## 8. API list (prefix `/api/v1`, Swagger at `/api/docs`)

Legend: 🔓 public · 👤 any logged-in user · 🛡 ADMIN or SUPER_ADMIN

### Health
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/health` | 🔓 | API + DB status |

### Auth
| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | `/auth/login` | 🔓 | Login with loginEmail + password. Sets cookies, also returns accessToken (for Swagger). |
| POST | `/auth/refresh` | 🔓 | Rotate refresh token, new access token |
| POST | `/auth/logout` | 👤 | Revoke refresh token, clear cookies |
| GET | `/auth/me` | 👤 | Current user + role + designation + priority |
| POST | `/auth/change-password` | 👤 | Old + new password (clears mustChangePassword) |
| POST | `/auth/forgot-password` | 🔓 | Sends reset link to notification email (always returns 200) |
| POST | `/auth/reset-password` | 🔓 | Token + new password (accepts reset links and set-password links) |

### Profile (my own)
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/profile` | 👤 | My full profile |
| PATCH | `/profile` | 👤 | Update names, mobile, phone, fax, wing, designation remark (additional charges: admin only since v1.16) |
| POST | `/profile/photo` | 👤 | Upload photo (jpeg/png/webp, max 2 MB) |
| DELETE | `/profile/photo` | 👤 | Remove photo |
| POST | `/profile/notification-email` | 👤 | Request change → verification mail to the new address |
| GET | `/profile/notification-email/verify?token=` | 🔓 | Confirm new notification email |
| POST | `/profile/login-email` | 👤 | v1.26: new login email + current password → verification link to the new address |
| POST | `/profile/login-email/resend` | 👤 | v1.26: send the link again (new token) |
| DELETE | `/profile/login-email` | 👤 | v1.26: cancel the pending login email change |
| GET | `/profile/login-email/verify?token=` | 🔓 | v1.26: confirm → the login email changes, the old address is notified |
| POST | `/profile/change-requests` | 👤 | Request a designation change (`LOGIN_EMAIL` → 400 since v1.26) |
| GET | `/profile/change-requests` | 👤 | My requests and their status |
| DELETE | `/profile/change-requests/:id` | 👤 | Cancel my own PENDING request |

### Users (admin)
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/users/directory` | 👤 | Minimal active officer list (id, names, designation, wing, photo) for the participant picker (q, wingId; designationId v1.20 incl. additional charges, §13.6) |
| GET | `/users` | 🛡 | Search/filter/paginate (q, wingId, designationId, role, isActive, passwordIsDefault, chargesNeedReview v1.16) |
| GET | `/users/:id` | 🛡 | Full user |
| POST | `/users` | 🛡 | Create officer with the default officer password (no forced change); the welcome mail never contains the password |
| PATCH | `/users/:id` | 🛡 | Edit any field including loginEmail and designation |
| PATCH | `/users/:id/status` | 🛡 | Activate / deactivate |
| PATCH | `/users/:id/role` | 🛡 | Make ADMIN / OFFICER (SUPER_ADMIN untouchable) |
| POST | `/users/:id/reset-password` | 🛡 | Reset to the default officer password, end all sessions, mail a notice (without the password) |

### Designations & wings
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/designations` | 👤 | List ordered by priority |
| POST | `/designations` | 🛡 | Create |
| PATCH | `/designations/:id` | 🛡 | Rename / change priority / deactivate |
| DELETE | `/designations/:id` | 🛡 | Delete only if no user uses it |
| GET | `/wings` | 👤 | List |
| POST | `/wings` | 🛡 | Create |
| PATCH | `/wings/:id` | 🛡 | Update |
| DELETE | `/wings/:id` | 🛡 | Delete only if unused |
| PUT | `/wings/:id/aliases` | 🛡 | v1.24: replace the extra names ("অন্য নাম") used by the notice matching |

### Change requests (admin)
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/change-requests` | 🛡 | List (filter by status, type) |
| POST | `/change-requests/:id/approve` | 🛡 | Apply change, notify officer |
| POST | `/change-requests/:id/reject` | 🛡 | Reject with note, notify officer |

### Meetings
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/meetings/today` | 👤 | My meetings today (dashboard default) |
| GET | `/meetings` | 👤 | My meetings by range (`from`, `to`, `status`, `role=organizer|participant`, page). Admin may pass `scope=all`. |
| GET | `/meetings/:id` | 👤 | Detail (organizer, participants, admins only); people with designation and wing; guest officers |
| POST | `/meetings/check-conflicts` | 👤 | Dry run of the conflict engine |
| POST | `/meetings/notice-extract` | 👤 (not SUPER_ADMIN) | Read a notice (multipart `file`: PDF / JPEG / PNG, max 5 MB, v1.22) → form fields + matched officers; nothing stored; 20/day (v1.21, §6.12) |
| POST | `/meetings` | 👤 | Create (409 on blocking conflict: lead rule, §6.4) |
| PATCH | `/meetings/:id` | 👤 | Update (organizer, internal chair or admin; re-runs conflict engine; lead rule on time or chair change) |
| POST | `/meetings/:id/cancel` | 👤 | Cancel with reason (organizer, internal chair or admin) |
| POST | `/meetings/:id/notice` | 👤 | Upload or replace the meeting notice (multipart `file`: PDF / JPEG / PNG, max 5 MB, v1.22; organizer only; not cancelled), §6.8 |
| GET | `/meetings/:id/notice` | 👤 | The notice: PDF / images inline, an old DOCX as attachment (v1.17; no new DOCX since v1.22); its people and admins, also cancelled |
| DELETE | `/meetings/:id/notice` | 👤 | Remove the notice (organizer only; not cancelled) |
| GET | `/meetings/:id/attachments` | 👤 | Other attachments (v1.17, §6.11): `items`, `canManage`, `max`; notice viewers |
| POST | `/meetings/:id/attachments` | 👤 | Add one (multipart `name` + `file`; organizer only; not cancelled; max 5) |
| GET | `/meetings/:id/attachments/:attachmentId` | 👤 | One attachment: PDF / images inline, an old DOCX as attachment |
| DELETE | `/meetings/:id/attachments/:attachmentId` | 👤 | Remove one (organizer only; not cancelled) |
| POST | `/meetings/:id/complete` | 👤 | Mark completed, save notes/minutes |
| DELETE | `/meetings/:id` | 🛡 | Hard delete (admin only) |

### Meeting minutes "সভা কার্যবিবরণী" (v1.11, §6.9; routes keep "decision")
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/decisions/summary` | 👤 | Pending / Complete counts of meetings I organize or chair (sidebar count, `/decisions` tabs) |
| GET | `/decisions?as=lead\|member&status=PENDING\|COMPLETE` | 👤 | Meetings by decision status (members: Pending only) |
| GET | `/meetings/:id/decision` | 👤 | Status, files, what I may do (its people and admins; others 403) |
| POST | `/meetings/:id/decision/files` | 👤 | Upload ONE file (multipart `files`, exactly one per request since v1.22.1; organizer, chair, members; after the start; not cancelled) |
| GET | `/meetings/:id/decision/files/:fileId` | 👤 | One file: PDF / images inline, an old DOCX as attachment (v1.17) |
| DELETE | `/meetings/:id/decision/files/:fileId` | 👤 | Delete (uploader, organizer or chair) |

### Conflicts
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/conflicts/mine` | 👤 | Conflicts on meetings I organize or attend (`?status=PENDING` default, `RESOLVED` = history); each meeting carries `organizedByMe` |
| GET | `/conflicts` | 🛡 | All conflicts (filter by status) |

### Notifications
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/notifications` | 👤 | My notifications (paginated, `unread=true` filter) |
| GET | `/notifications/unread-count` | 👤 | Bell badge number |
| PATCH | `/notifications/:id/read` | 👤 | Mark one read |
| PATCH | `/notifications/read-all` | 👤 | Mark all read |

### Reports
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/reports/me?period=&date=` or `?from=&to=` (v1.15) | 👤 | My summary + meeting list |
| GET | `/reports/me/pdf?period=&date=` or `?from=&to=` | 👤 | My report as PDF (inline, v1.17) |
| GET | `/reports/office?period=&date=` or `from=&to=`, `wingId`, `officerId`, `status`, `organizerWingId`, `chair`, `role`, page | 👤 scope (§6.10) | Office report "অফিস রিপোর্ট" (v1.15) |
| GET | `/reports/office/pdf?...` (same query incl. page) | 👤 scope (§6.10) | Office report PDF, exactly the on-screen rows; audited |

### Android app (v1.25 part 2, §15)
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/app/android-version` | 🔓 | `{ versionCode, versionName, apkUrl, minSupportedVersionCode, notes, apkSize }` from `ANDROID_APP_*`; 404 when not published |
| GET | `/app/android.apk` | 🔓 | Streams `APP_DOWNLOADS_DIR/bbs-meeting.apk` (fixed name); 404 when not published |

### Devices — push notifications (v1.26, §6.5)
| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | `/devices` | 👤 | `{ token, platform: "android", appVersion? }` → 204; upsert for me (a token of another user moves to me) |
| DELETE | `/devices` | 👤 | `{ token }` → 204; removes only my own token (logout in the app) |
| POST | `/devices/test` | 👤 | "পরীক্ষামূলক বিজ্ঞপ্তি" to my phones → `{ devices, sent }`; 503 push off, 404 no phone, 502 not accepted; 5/min |

### Me — Android app offline view (v1.27 part C, §15)
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/me/offline-meetings` | 👤 | My meetings (I am one of the people) from 7 days ago to 30 days ahead (Dhaka days), cancelled ones only from today on, max 200 (upcoming first) → `{ userId, generatedAt, from, to, truncated, meetings[{ id, title, date, startTime, endTime, venue, status, chair, organizer, members, agenda (≤ 600 chars), updatedAt }] }`; people = `{ name, designation }` only (no phone / email / id); `Cache-Control: private, no-store` |

### Admin
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/admin/stats` | 🛡 | Counts: users, meetings today/week, pending conflicts, pending change requests, failed mails |
| GET | `/admin/settings` | 🛡 | App settings: `noticeExtractionMethod`, `aiAvailable` (v1.21 part 2, §6.13); v1.23: `storageLimitGb`, `storageWarningPercent`, `storageCleanupEnabled` (§6.14) |
| PATCH | `/admin/settings` | 🛡 | Change `noticeExtractionMethod` (OCR / AI; AI only with a key) and (v1.23) `storageLimitGb`, `storageWarningPercent`, `storageCleanupEnabled` (all optional); audited `SETTING_CHANGED` |
| GET | `/admin/settings/storage` | 🛡 | v1.23: used space of meeting files, limit, file count, percent (§6.14) |
| GET | `/admin/settings/storage/preview` | 🛡 | v1.23: what the next cleanup run would remove; nothing is deleted (§6.14) |
| GET | `/audit-logs` | 🛡 | Audit trail (filter by actor, action, entity, date) |
| GET | `/admin/email-outbox` | 🛡 | Mail queue status, retry failed |
| GET | `/guest-contacts/suggest` | 👤 | v1.24: guest directory autocomplete (`q`, `field`); officers get no email / phone (§6.15) |
| GET | `/guest-contacts` | 🛡 | v1.24: guest directory, search + paged, with email and phone |
| GET / PATCH / DELETE | `/guest-contacts/:id` | 🛡 | v1.24: one entry / edit (audited) / delete (meetings keep their copy) |
| POST | `/guest-contacts/merge` | 🛡 | v1.24: `{ keepId, removeId }` — links move to the kept entry (audited) |
| POST | `/admin/email-outbox/:id/retry` | 🛡 | Retry one failed mail |

## 9. Security requirements (must all be implemented)

1. Passwords: argon2id; min 8 chars with letters + digits; not equal to the email; never returned by any API
   and never sent by mail. New accounts and admin resets get the default officer password (§6.2, owner decision
   2026-11-09); the mail only refers to "the default password the office announced".
2. Login: **no account lock** (owner decision, 2026-11-09).
   - One generic error for every failed login, known or unknown email, always suggesting "forgot password".
   - Progressive delay: after 5 consecutive failures for an email, each further attempt is answered only
     after 2 s, 4 s, 8 s, 16 s, then 30 s (cap). The delay runs before the password check (also for a correct
     password) and follows the same pattern for emails without an account, so neither the message nor the
     timing reveals whether an account exists. A correct password resets the counter.
   - Per-IP throttling on login; record lastLoginAt and failedLoginCount (`lockedUntil` stays unused).
3. Tokens: access token 15 min, refresh token 7 days with rotation and reuse detection (reuse → revoke all of that user's tokens). Refresh tokens stored hashed.
4. Cookies: `httpOnly`, `secure` in production, `sameSite=lax` (access) / `strict` (refresh, path `/api/v1/auth`). Bearer header also accepted for Swagger.
5. CSRF: for cookie-authenticated unsafe methods, check `Origin` against the allowed frontend origin.
6. Global `ValidationPipe` with `whitelist`, `forbidNonWhitelisted`, `transform`. Every input has a DTO.
7. `helmet` (explicit CSP; HSTS in production), strict CORS allowlist from `.env`, `@nestjs/throttler` globally:
   - requests with a valid access token are counted **per user id** (`THROTTLE_USER_LIMIT`, default 300/min), so
     officers behind one office NAT do not share a budget; everything else is counted **per client IP**
     (`THROTTLE_LIMIT`, default 100/min). The token check is signature + expiry only (no DB query).
   - login, forgot/reset/change password keep stricter limits **per IP** (`@ThrottleByIp()`, `auth.constants.ts`);
     mail-sending profile routes and PDF routes have their own lower limits (per user).
   - `TRUST_PROXY` so the real client IP is used behind nginx.
8. Env validated at startup; app refuses to start with missing/weak secrets. `.env` is git-ignored; `.env.example` is committed.
   In production it also refuses: Swagger without basic auth, `MAIL_DRY_RUN` not set explicitly, localhost in
   `CORS_ORIGINS`, or non-https `APP_URL`/`FRONTEND_URL` (secure cookies). `DEFAULT_OFFICER_PASSWORD` is
   required everywhere and must meet the password rule; it is allowed in production (owner decision
   2026-11-09), where startup logs one warning line "Default officer password is enabled" (never the value).
   v1.22.1: in production it also refuses `E2E_TEST_HOOKS=true`, a non-empty `MAIL_REDIRECT_TO`, `SMTP_USER`
   without `SMTP_PASSWORD` while mail is really sent, and any secret (`JWT_*`, `DB_PASSWORD`, `SMTP_PASSWORD`,
   `SWAGGER_PASSWORD`, `SEED_SUPER_ADMIN_PASSWORD`, `DEFAULT_OFFICER_PASSWORD`, `ANTHROPIC_API_KEY`) that still equals
   a value of `backend/.env.example` / `deploy/backend.env.production.example` or looks like a placeholder
   (`config/env-placeholders.ts`). The 32-character minimum applies to the JWT secrets (owner decision 2026-11-29);
   `DB_PASSWORD` and `SWAGGER_PASSWORD` are generated with the same secret command (DEPLOY.md). Every message names
   the variable, never its value. The upload folders (`UPLOAD_DIR/avatars`, `DECISION_UPLOAD_DIR` with `notices/`
   and `attachments/`) are created at startup on Linux and Windows.
9. Uploads: size limit, mime + magic-byte check, random file names, stored outside `src/`, served read-only.
   Meeting minutes files (v1.11, §6.9), the meeting notice (v1.13, §6.8) and the other attachments (v1.17, §6.11): magic bytes only (v1.22: PDF, JPEG, PNG,
   max 5 MB; DOCX / DOCM / .doc refused; v1.22.1: one file per request), image metadata stripped, private folder
   (`DECISION_UPLOAD_DIR`, notices in `notices/`, other attachments in `attachments/` (v1.17, §6.11), never static), only through the authenticated download with
   `nosniff`; an old DOCX (before v1.22) always as an attachment; PDF / images inline (v1.17), shown only through a Blob URL of the
   session-fetched bytes (§13.22). The notice extraction (v1.21, §6.12) uses the same checks but keeps the file in
   memory only and never stores it.
10. Authorization checked in services (organizer, internal chair or admin for meeting edit/cancel; organizer/admin
    for complete; SUPER_ADMIN protected).
11. Only parameterized queries (TypeORM query builder / repositories). No string-built SQL.
12. All tokens in links (reset, verify) are random 32 bytes, stored hashed, single-use, expiring.
13. Audit log for: login, user create/update/role/status, change-request decisions, meeting create/update/cancel/delete,
    meeting notice upload / replace / remove (`MEETING_NOTICE_UPLOADED` / `_REPLACED` / `_REMOVED`, v1.13; the v1.10
    `MEETING_NOTICE_EXPORTED` stays for old rows), other attachments add / remove (`MEETING_ATTACHMENT_ADDED` /
    `_REMOVED`, v1.17), notice extraction (`NOTICE_EXTRACTED`: method / success / duration only, v1.21; + AI counts, part 2), app settings
    (`SETTING_CHANGED`, v1.21 part 2), minutes file upload / delete
    (`MEETING_DECISION_UPLOADED` / `_DELETED`, v1.11), designation priority changes, the guest directory
    (`GUEST_CONTACT_CREATE` / `_UPDATE` / `_MERGE` / `_DELETE`, v1.24, §6.15).
14. Swagger enabled only when `SWAGGER_ENABLED=true` (off by default); in production only behind HTTP basic auth
    (`SWAGGER_USER`, `SWAGGER_PASSWORD`).
15. Errors never leak stack traces or SQL in production. Every request gets a request id, and the access log always
    writes it. **v1.24 (owner request 2026-12-02):** the id is sent back — the `X-Request-Id` header and the `requestId`
    field of error bodies — **only when the logged-in user is SUPER_ADMIN** (`req.user` from JwtAuthGuard;
    `visibleRequestId()` in `common/middleware/request-id.middleware.ts`, `RequestIdHeaderInterceptor`,
    `AllExceptionsFilter`). ADMIN, OFFICER and requests without a session (login, forgot password) never get it, nor do
    errors raised before the login check (rate limit, CSRF origin, unknown route). The messages themselves do not change;
    a 500 keeps the generic message. Logs never contain query parameters, request bodies, passwords or tokens.
16. Personal data seed files (officer list) are git-ignored.
17. AI notice reading (v1.21 part 2, §6.12–6.13): off by default; when on, only the notice content goes to Anthropic (office
    approval required), never the officer list. `ANTHROPIC_API_KEY` only in `.env`, never logged, printed, stored or
    returned; logs / audit only method, success, latency, token counts.

## 10. Environment variables (`backend/.env.example`)

```
NODE_ENV=development
PORT=4000
APP_URL=http://localhost:4000
FRONTEND_URL=http://localhost:3000
CORS_ORIGINS=http://localhost:3000
TZ=Asia/Dhaka

DB_HOST=localhost
DB_PORT=5432
DB_USER=bbs_meeting
DB_PASSWORD=change_me
DB_NAME=bbs_meeting
# DB_POOL_MAX=10                 # optional: pg pool size (default 5 in development/test, 10 in production)
# DB_CONNECTION_TIMEOUT_MS=10000 # optional: wait for a DB connection at most this long, then fail (cron jobs retry next tick)
# DB_IDLE_TIMEOUT_MS=30000     # optional: close idle pooled connections after this long

JWT_ACCESS_SECRET=at_least_32_random_characters
JWT_REFRESH_SECRET=another_32_random_characters
JWT_ACCESS_TTL=15m
JWT_REFRESH_TTL=7d

SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASSWORD=
MAIL_FROM="BBS সভা সূচি <no-reply@bbs.gov.bd>"
MAIL_DRY_RUN=true            # true = log mails instead of sending (development)
MAIL_REDIRECT_TO=               # v1.22.1: must stay empty (no such feature; production refuses to start when set)

UPLOAD_DIR=./uploads
MAX_UPLOAD_MB=2                 # profile photo, at most 5 (v1.22.1)
DECISION_UPLOAD_DIR=./storage/uploads   # v1.11: private minutes files, v1.13 also notices/ (never static; persistent, backed up)
SWAGGER_ENABLED=true
SCHEDULER_ENABLED=true          # cron jobs (mail worker, cleanups); false in e2e tests
SWAGGER_USER=                   # production: basic auth for /api/docs (required if SWAGGER_ENABLED=true)
SWAGGER_PASSWORD=               # production: at least 12 characters
TRUST_PROXY=false               # behind nginx: 1 (one proxy hop)
THROTTLE_LIMIT=100              # per minute per client IP, requests without a valid session (login/password routes stay stricter)
THROTTLE_USER_LIMIT=300         # per minute per logged-in user (counted by user id, not IP: one office NAT is fine)

SEED_SUPER_ADMIN_EMAIL=admin@bbs.gov.bd
SEED_SUPER_ADMIN_PASSWORD=
DEFAULT_OFFICER_PASSWORD=        # required: the one default officer password (letters + digits, ≥ 8); never commit it

ANTHROPIC_API_KEY=               # v1.21 part 2, optional: AI notice reading; empty = AI unavailable; secret, never commit it
NOTICE_AI_MODEL=claude-haiku-5-5 # model of the AI notice extractor
NOTICE_AI_TIMEOUT_MS=30000       # one AI request at most this long (5000–120000), then the local OCR

APP_DOWNLOADS_DIR=               # v1.25, optional: folder with bbs-meeting.apk (default F:\bbs\app-downloads on Windows, ./storage/app-downloads elsewhere)
ANDROID_APP_VERSION_CODE=        # v1.25, optional: versionCode of that APK (empty = not published → 404); must always increase
ANDROID_APP_VERSION_NAME=        # e.g. 1.0.1 (default: the version code)
ANDROID_APP_MIN_VERSION_CODE=    # builds below must update (0 / empty = none; ≤ ANDROID_APP_VERSION_CODE)
ANDROID_APP_NOTES=               # release notes for the update dialog (≤ 1000 characters)

FIREBASE_SERVICE_ACCOUNT_FILE=   # v1.26, optional: ABSOLUTE path of the Firebase service-account JSON (push); empty = push off
```

Production values: `deploy/backend.env.production.example` (v1.22.1, same names as `backend/.env.example`, no real
values; a unit test keeps both in sync).

e2e tests additionally read `backend/.env.test` (copy of the committed `.env.test.example`):
`DB_NAME_TEST=bbs_meeting_test`, `NODE_ENV=test`, `SCHEDULER_ENABLED=false`, `MAIL_DRY_RUN=true`,
`UPLOAD_DIR=./tmp/test-uploads`, `DECISION_UPLOAD_DIR=./tmp/test-decisions`. One-time SQL: `CREATE DATABASE bbs_meeting_test OWNER bbs_meeting;`

## 11. Seed data

1. Designations: the table in 6.1 (upsert by nameEn).
2. Wings: every distinct `wing_bn`/`wing_en` in the CSV, plus these cells (upsert by nameEn):
   ECDS Cell, SDG Cell, Planning and Development Cell, R&D Cell, PLS Cell (Bangla names as in the CSV's
   `additional_charges` column).
3. Super admin `admin@bbs.gov.bd` — a system account, not an officer: no designation, no wing,
   password from `SEED_SUPER_ADMIN_PASSWORD`, mustChangePassword = true. It cannot organize meetings
   (no designation = no priority).
4. Officers from `backend/src/database/seeds/data/officers.csv` (git-ignored, already cleaned; the
   Secretary is the first row). CSV columns:
   `source_sl, name_bn, name_en, designation_bn, designation_en, designation_remark, wing_bn, wing_en,
   organization_bn, organization_en, login_email, mobile, mobile_alt, office_phone, fax,
   additional_charges (" | "-separated), role`.
   - Rows without `login_email` are skipped and listed in the seed report.
   - notificationEmail = loginEmail (already verified).
   - Password: `DEFAULT_OFFICER_PASSWORD` with `passwordIsDefault = true` and `mustChangePassword = false`
     (owner decision 2026-11-09; before that: forced change).
   - additional_charges → `user_additional_charges` rows.
5. Seeds are idempotent: designations and wings are upserted; users are inserted only if their
   loginEmail does not exist yet (an existing user is never overwritten).
6. `npm run seed` prints a summary: created / skipped / already existing, with reasons.
7. **Production guard (v1.26):** officers are matched by login email only — neither the CSV nor `users` has a stable
   officer / employee ID (`source_sl` is just the sheet's row number). Since officers change their own login email
   (§6.2), a re-run on a live database could re-create an officer under the old address. So with
   `NODE_ENV=production` the seed refuses to run once any user exists (Bangla + English warning, exit code 2) unless
   `npm run seed -- --force` is given (it still prints the warning). Development / test and an empty production
   database are not affected (`seeds/seed-guard.ts`).

## 12. Build order

Backend: 1 scaffold & security baseline → 2 entities & migrations → 3 seeds → 4 auth →
5 users/designations/wings → 6 profile & change requests → 7 notifications & mail outbox →
8 meetings & conflict engine → 9 reports & PDF → 10 audit, tests, hardening.
**Status: backend steps 1–10 are complete** (see `docs/API.md`, `docs/SECURITY.md`; tag `backend-v1.0`).

Frontend: F1 scaffold, auth pages, app layout, dashboard → F2 meetings (form with live conflict check, detail,
cancel/complete), calendar (removed in v1.15), conflicts, notifications → F3 reports + PDF, profile, admin panel, production
readiness (accessibility, error pages, CSP, standalone build, deployment guide).
**Status: F1, F2 and F3 are complete. The whole system is finished (tag `v1.0`).**

Release **v1.5** (2026-11-16, tag `v1.5`): (1) dashboard card for conflicts on my meetings removed;
(2) wording "সময় কনফ্লিক্ট" / the term for overlapping meetings (§13.12; "কনকারেন্ট সভা" since v1.18); (3) priority numbers hidden (§6.1); (4) priority from
the chair (§6.3); (5) informational conflict notice (§6.4); (6–7) meeting form without the priority box,
the green heading and the duration buttons (§13.6); (8) WebKit Bangla font (§13.10); (9) guest officers (§6.7).

Release **v1.9** (2026-11-17, tag `v1.9`, part 1 of 3): (A) the organizer is displayed as their wing (§13.17);
(B) "কক্ষ" → "স্থান" / "Room" → "Venue", and the venue is required (§13.17).

Release **v1.10** (2026-11-17, tag `v1.10`, part 2 of 3): (A) the three-dot row menu on every meeting row (§13.18)
and edit/cancel for the internal chair (§6.3); (B) the meeting notice PDF "সভার নোটিশ" (§6.8); (C) the admin
office report page shows the organizer as the wing (§13.17), e2e test for completing a meeting without a venue.

Release **v1.11** (2026-11-17, tag `v1.11`, part 3 of 3): meeting decisions (§6.9, §13.19; renamed in v1.13).

Release **v1.12** (2026-11-19, tag `v1.12`, part A): duplicate (since v1.18: concurrent) meetings warn; only the organizer rule blocks (§6.4).

Release **v1.13** (2026-11-19, tag `v1.13`, part B of 3): (A) the generated notice PDF removed; (B) the uploaded meeting
notice "সভার নোটিশ" (§6.8, §13.6, §13.18); (C) "সভা সিদ্ধান্ত" → "সভা কার্যবিবরণী" / "Meeting minutes", minutes accept DOCX
(§6.9, §13.19); (D) the lead rule also checks the internal chair, on every time or chair change (§6.4).

Release **v1.14** (2026-11-20, tag `v1.14`, part C of 3): the report PDFs (my report and the office report) became the
schedule "কর্মসূচি" (A4 landscape, one table, §6.6); the web report pages are unchanged.

Release **v1.15** (2026-11-20, tag `v1.15`; progress in `docs/progress/v1.15.md`): (1) the calendar removed (§13.12);
(2) the fiscal year removed from the reports (§6.6); (3) the date range picker on "আমার রিপোর্ট" (§6.6, §13.7);
(4) the office report "অফিস রিপোর্ট" rebuilt for admins, OFFICE and WING viewers (§6.10, §13.21).

Release **v1.16** (2026-11-20, tag `v1.16`; progress in `docs/progress/v1.16.md`): (1) one label for every PDF button
(§13.12); (2) structured additional charges, admin only, used for the office report scope (§6.2, §6.10).

Release **v1.17** (2026-11-23, part 1 of 3): the shared file viewer side panel (§13.22) for the report PDFs ("PDF দেখুন"),
the meeting notice and the minutes files; PDF / images inline, DOCX attachment; `noticeMime` in the list APIs (§6.8).
Part 2 of 3: the other attachments "অন্যান্য সংযুক্তি" (§6.11, §13.6; migration `MeetingAttachments1795300000000`) and,
on the meeting detail page, the attachments and the minutes files with View / Download (§13.22); one minutes item in
every row menu by status — Upload while Pending, View / Download when Complete — and the panel link "ফাইল যোগ / মুছুন" (§13.18).
Part 3 of 3: one required-field mark for every form (§13.6a) — no "ঐচ্ছিক" / "optional" text anywhere.

Release **v1.18** (2026-11-23): (1) "কনকারেন্ট সভা" / "Concurrent meetings" replaces the v1.5 term everywhere
(§13.12, §13.14); (2) default meeting duration 45 minutes, the end time follows the start time (§13.6).

Release **v1.19** (2026-11-23): minutes required yes / no per meeting — `meetings.minutesRequired` (migration
`MeetingMinutesRequired1795400000000`), the form checkbox, the minutes status rules and the detail-page line (§6.9, §13.6,
§13.19).

Release **v1.20** (2026-11-25): participant picker designation filter next to the wing filter, including structured
additional charges, and "add everyone in this list" for the current wing + designation (§13.6;
`GET /users/directory?designationId=`). Reworked the same day: the separate group-add box was removed, the v1
picker restored.

Release **v1.21** part 1 of 3 (2026-11-25, no tag): "fill the meeting form from the notice" — backend only:
`POST /meetings/notice-extract` with local OCR (tesseract.js, traineddata in `backend/assets/tessdata/`), the fixed-format
parser and officer matching (§6.12). No migration. Part 2: an AI extractor; part 3: the form UI.
Part 2 of 3 (2026-11-25, no tag): the optional AI extractor (`@anthropic-ai/sdk`, structured JSON validated with zod, OCR
fallback, 1-hour sha256 cache) and the admin page "সেটিংস" with the setting `noticeExtractionMethod` (§6.12, §6.13).
Migration `AppSettings1795500000000` (table `app_settings`). New env: `ANTHROPIC_API_KEY`, `NOTICE_AI_MODEL`,
`NOTICE_AI_TIMEOUT_MS`.
Part 3 of 3 (2026-11-25, no tag): the form UI — the notice field moved to the top of the meeting form, "নোটিশ থেকে
পূরণ করুন" with the summary box, the yellow "নোটিশ থেকে" markers and the review of the chair and the distribution list
(sure / সম্ভাব্য মিল / মেলেনি, guest prefill) (§13.6). Frontend only; no migration, no API change.

Release **v1.22** part 1 (2026-11-29, no tag): (1) the dashboard "মোট ঘণ্টা" card removed (reports keep their hours,
§13.20); (2) "অতিথি হিসেবে যোগ করুন" also on the "সম্ভাব্য মিল" lines of the notice fill, participants and chair (§13.6);
(3) the dashboard tab "এই বছর" with "আরও দেখুন" paging (§13.20); (4) meeting file uploads (notice, other attachments,
minutes, notice extraction) only PDF / JPG / PNG, max 5 MB, checked on the server (magic bytes + size) and in the UI;
old DOCX files stay downloadable; DOCX text extraction and the `mammoth` dependency removed (§6.8, §6.9, §6.11, §6.12).
No migration. Removed message codes: `DECISION_FILE_MACRO`, `NOTICE_FILE_TOO_LARGE`, `ATTACHMENT_FILE_TOO_LARGE`.

Release **v1.22.1** (2026-11-29, tag `v1.22.1`; progress in `docs/progress/v1.22.1.md`): cleanup + deploy prep —
unused dependencies, dead code and message keys removed; Windows-safe code (stored photo path with `/`, Puppeteer
Chrome next to the app on Windows, cross-platform `postbuild` / `start:prod`, `.gitattributes`); production start-up
checks (§9.8); one file per minutes upload request (§6.9); `MAX_UPLOAD_MB` at most 5; proxies 6 MB; deployment for
Ubuntu or Windows Server (§14). Removed message codes: `CHARGE_NOT_STRING`, `CHARGE_TOO_LONG`; new:
`DECISION_ONE_FILE_PER_REQUEST`. No migration.

Release **v1.23** part 1 (2026-12-01, no tag; progress in `docs/progress/v1.23.md`): storage limit for meeting files with
the nightly cleanup of old files of completed / cancelled meetings, the admin warning, the settings section
"ফাইল সংরক্ষণ" with Preview, and the "removed" text (§6.14). Migration `FileSoftDelete1795600000000`. New message codes:
`SETTINGS_STORAGE_LIMIT_INVALID`, `SETTINGS_STORAGE_WARNING_INVALID`, `SETTINGS_STORAGE_CLEANUP_INVALID`,
`SETTINGS_NOTHING_TO_CHANGE`, `FILE_REMOVED_FOR_STORAGE`; audit `STORAGE_FILE_REMOVED`, `STORAGE_CLEANUP_RUN`;
notifications `STORAGE_WARNING`, `STORAGE_OVER_LIMIT`.
Prompt 2 (parts 2–4, 2026-12-01, no tag): backups copy only new files with a 30-day keep for removed ones, lockfiles
that install with npm 11.19 on Windows + `scripts/check-lockfile.mjs`, Windows Server 2016 lessons in the deploy files
and DEPLOY.md Part B (§14). No migration, no API change.

Release **v1.24** prompt 1 (2026-12-02, no tag; progress in `docs/progress/v1.24.md`): part 1 — the request id
("অনুরোধ নম্বর") only for a SUPER_ADMIN (§9.15, §13.5); part 2 — buttons and cards of the notice-fill review and the
shared button variants officer / guest / dismiss (§13.23). No migration, no new message code.
Prompt 3, part 4 (2026-12-02, no tag): notice matching by designation and wing — sure / possible / group cards / chair /
signatory / arrangement lines / head count / the copy section ignored, normalization and wing aliases (§6.12). Migration
`WingAliases1795800000000`. New message codes: `WING_ALIAS_TAKEN`, `WING_ALIAS_DUPLICATE`, `WING_ALIASES_NOT_ARRAY`,
`WING_ALIASES_MAX`, `WING_ALIAS_NOT_STRING`, `WING_ALIAS_EMPTY`, `WING_ALIAS_TOO_LONG`. Response fields `signatory`,
`headCount`, `participants.groups`, `maybe[].arrangement`.
Prompt 2, part 3 (2026-12-02, no tag): the guest directory "অতিথি তালিকা" (§6.15); guests need only a name (designation,
organization and email optional; no email → no mails, §6.7); guest matching in the notice fill. Migration
`GuestDirectory1795700000000` (with backfill). New message codes: `GUEST_DUPLICATE_CONTACT`, `GUEST_ORGANIZATION_REQUIRED`,
`GUEST_ORGANIZATION_TOO_LONG`, `GUEST_DESIGNATION_TOO_LONG`, `GUEST_CONTACT_NOT_FOUND`, `GUEST_CONTACT_EMAIL_TAKEN`,
`GUEST_CONTACT_MERGE_SAME`, `GUEST_CONTACT_EMAIL_IS_OFFICER`, `GUEST_CONTACT_NOTHING_TO_CHANGE`, `GUEST_SEARCH_REQUIRED`,
`GUEST_SUGGEST_LENGTH`, `GUEST_SEARCH_TOO_LONG`, `GUEST_SUGGEST_FIELD`, `GUEST_PHONE_INVALID`, `GUEST_PHONE_TOO_LONG`;
audit `GUEST_CONTACT_CREATE` / `_UPDATE` / `_MERGE` / `_DELETE`; notice warning `DUPLICATE_GUEST`.
Tagged **v1.24** after testing (`docs/progress/test-v1.24.md`).

Release **v1.24.1** (2026-12-02, owner decision after the v1.24 real-OCR check): notice matching by the **whole title** — a
designation is never found inside a longer title (প্রকল্প পরিচালক ≠ পরিচালক), spelling variants stay equal; a title that is
no designation is looked up in the additional-charge notes before the guest directory (§6.12). Backend only; no migration,
no API change, no new message code.

Release **v1.25** part 1 (2026-12-05, no tag; progress in `docs/progress/v1.25.md`): the Android app in `mobile/` — a
Flutter WebView shell around the live website (§15). No backend or frontend change, no migration. Part 2: the server side of
the update check.
Part 2 (2026-12-05, no tag): the server side — public `GET /api/v1/app/android-version` and `GET /api/v1/app/android.apk`
(`backend/src/modules/app-release/`, env `APP_DOWNLOADS_DIR` + `ANDROID_APP_*`, all optional), the public page `/app`
"মোবাইল অ্যাপ" with the link on the login page and in the user menu (Android browsers only, never inside the app), the
app's update path moved to `/api/v1/app/android-version`, and DEPLOY.md B14 + `deploy/windows/publish-apk.ps1`. No migration.
New message code: `APP_NOT_PUBLISHED`.
Fixes (2026-12-05/06): downloads and file viewing inside the app (the page hook reads Blobs with `FileReader`, because
the CSP `connect-src 'self'` blocks `fetch(blob:)`; in-app PDF / image viewer with "ডাউনলোড" and "শেয়ার"); one-tap
"দেখুন" inside the app (`frontend/lib/in-app-viewer.ts`, §13.22); the shared table's scroll box is `relative` (the
`sr-only` column labels widened the page on phones); the panel's close button "বন্ধ করুন" in Bangla; publish the arm64
release APK (about 27 MB; universal about 72 MB). No migration, no new message code.
Tagged **v1.25.0** after testing (`docs/progress/v1.25.md`, "Test stage").

Release **v1.26** part A (2026-12-07, no tag): push notifications — backend + frontend (§6.5): `PushChannel` on every bell
notification, meeting reminders (bell + push, no e-mail), `/devices` API, logout in the app removes the phone's token, the in-app
"পরীক্ষামূলক বিজ্ঞপ্তি পাঠান" button, `deploy/windows/enable-push.ps1` + DEPLOY.md B15. Migration
`PushNotifications1795900000000` (tables `device_tokens`, `meeting_reminders`). New env `FIREBASE_SERVICE_ACCOUNT_FILE`.
New message codes: `PUSH_TOKEN_INVALID`, `PUSH_PLATFORM_INVALID`, `PUSH_APP_VERSION_INVALID`, `PUSH_DISABLED`,
`PUSH_NO_DEVICE`, `PUSH_TEST_FAILED`; notification type `MEETING_REMINDER` (bell + push); `GET /health` gains `push`.
Part B (2026-12-07, no tag): the app side (§15) — `firebase_core`, `firebase_messaging`, `flutter_local_notifications`, the
Google services Gradle plugin (`google-services.json` git-ignored), POST_NOTIFICATIONS asked once after login, token
registration, the `getPushToken` handler (renamed from part A's `bbsPushToken`), channel "meetings", taps, white status-bar
icon; app version 1.1.0+2 (compileSdk 37 for the new plugins; targetSdk unchanged).
Part C (2026-12-07, no tag): the officer changes the login email without admin approval (§6.2) — card "লগইন ও নিরাপত্তা"
on the profile (login email + password), verification link to the new address, notice to the old one, sessions stay.
Migration `LoginEmailSelfService1796000000000` (users: `pendingLoginEmail`, `loginEmailTokenHash`,
`loginEmailTokenExpiresAt`; pending `LOGIN_EMAIL` change requests cancelled). New routes `POST/DELETE /profile/login-email`,
`POST /profile/login-email/resend`, `GET /profile/login-email/verify`; page `/verify-login-email`. New audit actions
`LOGIN_EMAIL_CHANGE_REQUEST`, `LOGIN_EMAIL_CHANGE_RESEND`, `LOGIN_EMAIL_CHANGE_CANCEL`, `LOGIN_EMAIL_CHANGED`. New message
codes `LOGIN_EMAIL_REQUESTED`, `LOGIN_EMAIL_RESENT`, `LOGIN_EMAIL_CANCELLED`, `NO_PENDING_LOGIN_EMAIL`, `LOGIN_EMAIL_CHANGED`,
`CHANGE_REQUEST_LOGIN_EMAIL_SELF_SERVICE`, `CHANGE_REQUEST_LOGIN_EMAIL_NOT_APPROVABLE`.
Seed guard (2026-12-07): in production the seed refuses to run once users exist unless `--force` (§11.7).
Tagged **v1.26.0** after testing (`docs/progress/v1.26.md`, "Test stage").

Release **v1.27** part A (2026-12-10, no tag; progress in `docs/progress/v1.27.md`): mobile layout fixes (§13.16) — no
page scrolls sideways at 360-412 px (grids get a one-column template on phones, shared fields and controls may shrink
(`min-w-0`), date/time fields shrink on iOS/Android); the report chart's day/month labels are whole on phones (fewer, not
clipped); the notification panel spans the phone screen; 44 px touch targets on phones (header buttons, tabs, status
chips, password "দেখুন"); the participant search row stacks at 1024-1279 px. Desktop (1280 px and up) unchanged. Tests
`e2e/v127-mobile-overflow.spec.ts`, `e2e/v127-mobile-screens.spec.ts`. No backend change, no migration, no new message code.

Release **v1.27** part B (2026-12-10, no tag): scan the meeting notice with the phone camera in the Android app (§15,
app **1.2.0+3**): bridge handler `scanNotice` (Google Play services document scanner: edges, crop, deskew, up to 10
pages; one page → JPEG, several → an image-only PDF; under 5 MB at ≈ 200–300 DPI) and the notice field's button
"ক্যামেরা দিয়ে স্ক্যান করুন" (app 1.2.0+ only); the scan takes the path of a chosen file (no new OCR path). For
everyone: a JPG / PNG notice over 5 MB is made smaller in the browser (§6.8). Backend: no code change, new tests for
scanned multi-page PDFs and scanner JPEGs. No migration, no new permission.
Follow-up: the OCR reads up to 3 PDF pages with a 100 s time guard (`OCR_PAGES_SKIPPED`, §6.12).

Release **v1.27** part C (2026-12-10, no tag): offline meeting view in the Android app (§15, app still 1.2.0+3) —
`GET /me/offline-meetings` (§8), the app keeps one app-private copy of my meetings (7 days back to 30 ahead), shows it
from the offline screen ("সংরক্ষিত সভা দেখুন") and deletes it on the login page, on logout and on a user switch. No
migration.
Test stage (2026-12-10): OCR time guard lowered to 100 s; pdf.js page images checked by type tag (realm-safe), backend
`npm test` runs Jest with `--experimental-vm-modules` like the e2e. All suites green (`docs/progress/v1.27.md`).
Tagged **v1.27.0** after testing. Android app **1.2.0+3**. No migration.

## 13. Frontend (`frontend/`)

### 13.1 Stack
Next.js 16 (App Router), React 19, TypeScript strict, Tailwind CSS 4, ESLint, npm.
Server data: `@tanstack/react-query`. Forms: `react-hook-form` + `zod` (rules mirror the backend DTOs).
Dates: `date-fns` + `date-fns-tz`, always shown in Asia/Dhaka. Font: **NikoshBAN** for Bangla (`next/font/local`,
self-hosted from `app/fonts/NikoshBAN.ttf`); **Times New Roman** from the user's computer for English (§13.10). No UI kit: small own components in `components/ui`. e2e tests: Playwright.

### 13.2 Folder structure
```
frontend/
├── app/
│   ├── (public)/        login, forgot-password, reset-password, set-password, verify-email
│   ├── (app)/           pages that need a session (layout = AuthGuard + AppShell); admin/ has its own
│   │                    layout (AdminGate: 404 for officers + admin sub-menu)
│   ├── layout.tsx       font, providers (React Query, toasts, offline banner, AuthProvider)
│   └── not-found.tsx, error.tsx, global-error.tsx    404 and 500 pages
├── proxy.ts             Content-Security-Policy with a per-request nonce
├── components/
│   ├── ui/              Button, Input, Select, Textarea, Modal, ConfirmModal, Badge, Card, Table, Tabs,
│   │                    Pagination, Spinner, EmptyState, Toast, Alert
│   ├── layout/          header, sidebar/drawer, notification bell, user menu, guard, offline banner
│   ├── auth/  dashboard/  meetings/  conflicts/  notifications/
│   ├── reports/  profile/  change-requests/  admin/
├── lib/                 api.ts (fetch client + file download), endpoints.ts, api-schema.ts (generated),
│                        types.ts, schemas.ts (zod), format.ts (Bangla digits/dates), time.ts (Dhaka ranges),
│                        report-period.ts, phone.ts, user-policy.ts, audit-diff.ts, roles.ts
├── messages/bn.ts       every UI text (one typed object; English can be added later)
├── providers/           AppProviders, AuthProvider
└── e2e/                 Playwright tests + global setup (dedicated test officer)
```

### 13.3 Pages
| Path | Group | Built in |
|---|---|---|
| `/login`, `/forgot-password`, `/reset-password?token=`, `/set-password?token=`, `/verify-email?token=` | public | F1 |
| `/change-password` | app (voluntary; forced only for the SUPER_ADMIN while `mustChangePassword`) | F1 |
| `/dashboard` (default after login): today's meetings, week/month/year tabs (year since v1.22, paged with "আরও দেখুন") with the status filter সকল / চলমান / সম্পন্ন (v1.15, §13.20), today's summary (total, organized, attended — the conflict card was removed in v1.5, the hours card in v1.22), pending-conflict warning | app | F1 |
| `/meetings` (filters, admin "সকল সভা"), `/meetings/new?start=&end=`, `/meetings/:id`, `/meetings/:id/edit` | app | F2 |
| `/conflicts` (pending, resolved, admin all), `/notifications` | app | F2 |
| `/reports?period=&date=&page=` | app | F3 |
| `/office-report` (v1.15, §6.10, §13.21; `/admin/reports` redirects here with the same query) | app; admins, OFFICE and WING viewers (NONE: the page shows 403, the API answers 403) | v1.15 |
| `/decisions`, `/meetings/:id/decision` (meeting minutes "সভা কার্যবিবরণী") | app | v1.11 |
| `/profile` | app | F3 |
| `/admin`, `/admin/users` (+ `/new`, `/:id`), `/admin/designations`, `/admin/wings`, `/admin/change-requests`, `/admin/meetings`, `/admin/conflicts`, `/admin/email-outbox`, `/admin/audit-logs` | app, ADMIN/SUPER_ADMIN only (others see the 404 page) | F3 |
| `/admin/settings` (app settings "সেটিংস": notice reading method, §6.13; v1.23: "ফাইল সংরক্ষণ", §6.14) | app, ADMIN/SUPER_ADMIN only | v1.21 part 2 |

Unknown addresses show the Bangla 404 page; a rendering error shows the 500 page with "আবার চেষ্টা করুন".

### 13.4 Auth handling
- The browser talks only to the Next.js server. `next.config.ts` rewrites `/api/v1/*` and `/uploads/*` to
  `BACKEND_URL` (`frontend/.env.local`), so the backend's httpOnly cookies are same-origin. Tokens are never
  read by JavaScript and never stored in localStorage/sessionStorage.
- `lib/api.ts`: `credentials: "include"`, JSON parsing, errors → `ApiError` (Bangla backend message + `requestId`,
  present only for a SUPER_ADMIN since v1.24, §9.15; `requestIdOf()`).
  On 401 it calls `POST /auth/refresh` once (one refresh in flight, shared) and retries the request once.
- `AuthProvider` loads `GET /auth/me`. `(app)` layout guard: no session → `/login?next=<path>` (only same-site
  paths are accepted; a session that ends while the user is working → `/login?next=<path>&reason=expired`
  with the note "সেশনের মেয়াদ শেষ হয়েছে…"; "Logout" goes to plain `/login`); `mustChangePassword` →
  `/change-password` with a reduced layout (since 2026-11-09 only the
  SUPER_ADMIN can have it; officers on the default password see **no banner or reminder**). Logout calls
  `POST /auth/logout` and clears the React Query cache. Role helpers in `lib/roles.ts` (`isAdmin`); the backend
  checks every permission again.
- The browser's `Origin` is `FRONTEND_URL`, which must be listed in the backend's `CORS_ORIGINS` (CSRF check).

### 13.5 Design rules
- All UI text from `messages/bn.ts`: Bangla, with common office words in English (word list in §13.12); numbers and dates with Bangla digits via `lib/format.ts`; all
  times in Asia/Dhaka (week Sunday–Saturday, same as the backend).
- Simple and calm; colours from the BBS logo as theme tokens (v1.8, §13.16): primary green `#016b4f`, red `#e8323f`
  only for danger and errors, near-black text.
- Responsive: sidebar on large screens, a menu button with a drawer on phones and tablets.
- Accessible: visible keyboard focus everywhere, labels on every field, native `<dialog>` for modals/drawer.
- Modals are native `<dialog>` elements (focus stays inside, Escape closes, focus returns to the opener);
  every dangerous action asks for confirmation. Toasts, the conflict panel, the report range and the offline
  message are `aria-live`. Text and badge colours keep a contrast of at least 4.5:1.
- **No icons in the UI, except two in the top header: the notification bell and the profile icon** (owner
  decisions 2026-11-09 and 2026-11-14), **and the three-dot "⋮" button of the meeting row menu** (v1.10, owner
  decision 2026-11-17, §13.18), **and a small lock in the locked wing select of the office report** (v1.15, owner
  decision 2026-11-20, §13.21: `components/reports/lock-icon.tsx`, `data-lock-icon`, `aria-hidden`, only inside
  `[data-locked-wing]` next to the disabled select), **and, only inside the notice-fill review, the aria-hidden glyphs
  "✓" of a done card and "▾ / ▴" of "আরও দেখুন / কম দেখুন"** (v1.24, owner decision 2026-12-02, §13.23,
  `data-v124-glyph`). Everything else stays text-only: no other SVG icons, no icon components or
  libraries, no emoji or symbols used as icons, no other icon-only buttons. Examples: "মেনু", "বন্ধ করুন",
  "আগের" / "পরের", status and conflicts as coloured text badges, the protected SUPER_ADMIN as the text badge
  "সুরক্ষিত". The browser-tab favicon stays; charts are allowed. The BBS logo is not an icon and is allowed only in
  the places listed in §13.16.
  - The two icons are small inline SVG components written in the project (`components/layout/header-icons.tsx`):
    no icon library, no external request, 24 px, coloured with `currentColor`, inside round 40 px buttons with
    the normal visible keyboard focus; they also fit at phone width.
  - **Bell:** unread count as a small red badge (Bangla digits, hidden when 0, "৯+" above 9); `aria-label`
    "Notification, ৩টি Unread" (just "Notification" when 0), tooltip "Notification"; opens the notification dropdown.
  - **Profile:** the user's photo when there is one, otherwise a person icon; `aria-label` and tooltip = the
    user's name; opens the menu with the name and designation on top, then প্রোফাইল, Password পরিবর্তন, লগআউট.
  - The Playwright "no icons" test allows exactly these two (`data-header-icon`, inside their header buttons)
    and fails for any other icon or `<svg>`.
- Every data view has loading, empty and error states; errors show the backend message. The line
  "অনুরোধ নম্বর: …" / "Request ID: …" (`components/ui/request-id-line.tsx`) appears only when the response carried an id,
  i.e. only for a SUPER_ADMIN (v1.24, §9.15): error alerts, forms, toasts, the 500 pages and the notice fill.

### 13.6 Meeting form and live conflict check (F2)
- One form for create and edit; Dhaka date + start/end time (both typed; end after start, Asia/Dhaka logic
  unchanged; the quick-duration buttons and the time-zone hint were removed in v1.5 and stay removed — no duration
  text either), venue ("স্থান", required since v1.9), https link,
  participants from `GET /users/directory` (name search + wing + designation filters, below).
- **Participant picker: name + wing + designation (v1.20, reworked 2026-11-25, owner decision)**
  `components/meetings/participant-picker.tsx` (helpers in `lib/group-add.ts`). The v1 behaviour stays: the name
  search, the "উইং" / "Wing" filter ("সব উইং"), the officer list with a "যোগ করুন" button per row, "আরও দেখুন"
  and the add-all button with its count confirmation. v1.20 adds a third filter **"পদবি" / "Designation"** ("সব পদবি"
  / "All designations" + every active designation; no priority, §6.1) in the same top row, next to "উইং". The
  separate v1.20 group-add box (two selects, checkbox list, "নির্বাচিতদের যোগ করুন") was removed and stays removed.
  - The list shows the officers matching the name search AND wing AND designation together
    (`GET /users/directory?q=&wingId=&designationId=`, `directory-filter.ts`; one query with a correlated `EXISTS`
    on `user_additional_charges`, no N+1): designation only → main designation OR a structured additional charge
    with that designation (`user_additional_charges.designationId`), every wing; wing + designation → main
    designation in that wing, OR such a charge whose wing — the officer's own wing when the charge has none — is that
    wing. Rows that match only through a charge carry `matchedCharge` (designation, wing; one batch query per page)
    and the row's second line shows the charge: "[পদবি] (অতিরিক্ত দায়িত্ব) · [উইং]"; otherwise "পদবি · উইং".
  - **Add-all:** shown when a wing or a designation is selected: "এই তালিকার সবাইকে যোগ করুন (N জন)" / "Add
    everyone in this list (N)" (N live, Bangla digits in bn mode via `lib/format.ts`). It adds everyone matching the
    current wing + designation filters (all pages; the name search does not narrow it). N and the addition skip
    people already added, the organizer, officers without a designation (frontend) and inactive accounts and the
    SUPER_ADMIN (backend). Disabled at N = 0 and while the 200-people limit is reached (adding stops at the limit).
    The click opens the confirmation modal as before: "এই তালিকার সবাইকে যোগ করবেন?" / "[পদবি, উইং]-এর N জন Active
    কর্মকর্তাকে অংশগ্রহণকারী হিসেবে যোগ করা হবে।" with "Cancel" and "সবাইকে যোগ করুন". Added people are ordinary chips
    (removable one by one) and the live conflict check runs for them as usual. No icons.
  - Tests: backend `test/users.e2e-spec.ts` (v1.20 block); frontend `tests/unit/group-add.test.ts`, `e2e/v120.spec.ts`.
- **Default duration 45 minutes (v1.18, owner decision 2026-11-23).** Create: the end time is filled as start + 45
  minutes (the default slot is the next half hour + 45 min; `/meetings/new?start=` without a valid `end` also gets
  + 45 min). The user may change the end time by hand. Whenever the start time changes later, the end time moves
  with it and keeps the current duration (45 min, or what the user set; an invalid or empty end falls back to the
  last known duration). Edit: loading never changes the stored end time; changing the start time moves the end and
  keeps the meeting's duration. The end is capped at 23:59 of the same day; the usual validation (end after start,
  at most 12 h) still decides. Helpers `DEFAULT_MEETING_MINUTES`, `durationMinutes`, `moveEndWithStart` in
  `lib/meeting-time.ts` (test `tests/unit/meeting-time.test.ts`; e2e `e2e/v118.spec.ts`).
- v1.5: no priority box. Directly above the chair select, the section "অতিথি কর্মকর্তা"
  (`guest-officers.tsx`): নাম, পদবি, প্রতিষ্ঠান (v1.24), Email and "যোগ করুন" (v1.24: enabled once the **name** is
  filled and the email, now optional, is valid and new when given; Enter adds instead of submitting; fields clear after
  adding; inline errors for an invalid or duplicate email); under Email the muted hint "email দিলে অতিথি updated
  notification পাবেন।" / "Add an email so the guest receives updated notifications." (no required mark). The list
  "নাম — পদবি — প্রতিষ্ঠান — email" (or "email নেই") with "বাদ দিন". The chair select lists the organizer, the
  participants and the guests ("নাম (অতিথি কর্মকর্তা)", stored as `guest:<key>` in the form — v1.24: the stored
  guest's id or a new key, no longer the email); removing the guest who chairs clears the chair. The detail page has
  an "অতিথি কর্মকর্তা" section (v1.24: "email নেই" for a guest without one); guests are editable.
- v1.24 part 3 (§6.15): typing a guest's name, designation or organization (≥ 2 characters, 250 ms) offers entries of
  the guest directory ("অতিথি তালিকা থেকে বেছে নিন": name, designation · organization — never email or phone); picking one
  fills the fields and links it (then the server uses its stored email). A guest from the notice ("অতিথি হিসেবে যোগ
  করুন") gets the notice text **exactly as written** in the name field (trimmed, normalizeBangla only), designation and
  organization stay empty, the section scrolls into view and the Email field gets the focus.
- Whenever the time or the people change, `POST /meetings/check-conflicts` runs 600 ms later (older requests
  aborted): green = only the line "এই সময়ে নির্বাচিত কারও অন্য কোনো সভা নেই।" (no heading, v1.5), amber (v1.12) =
  "নির্বাচিত কর্মকর্তাদের কারও এই সময়ে আরেকটি সভা আছে" with the list of clashes; Save stays enabled, no extra
  confirmation; red = only the lead rule (§6.4): "আয়োজক একই সময়ে আরেকটি সভার আয়োজক বা সভাপতি। সময় বদলান।" and/or
  (v1.13, from `blockedBy`) "সভাপতি একই সময়ে আরেকটি সভার আয়োজক বা সভাপতি। সময় বা সভাপতি বদলান।", Save disabled. Only an officer chair is sent to the check. A 409 on save shows the same red panel and keeps the form data.
- **Minutes required (v1.19, §6.9):** below the venue / link row, a native checkbox "এই সভার কার্যবিবরণী আপলোড করতে
  হবে" / "Minutes must be uploaded for this meeting", **checked** by default on create; edit shows the stored value.
  Everyone who can open the form (organizer, internal chair, admin) can change it. No required mark (a checkbox is
  never "required" in `lib/required-fields.ts`). Owner's wording: "আপলোড" in Bangla here (like the row menu).
- **Meeting notice field (v1.13, §6.8)** `components/meetings/notice-field.tsx` — since v1.21 part 3 the **first field of
  the form, above the title** (the chair editing never sees it, so the form starts with the title): label "সভার নোটিশ" / "Meeting notice",
  hint "PDF, JPG বা PNG; সর্বোচ্চ ৫ MB" / "PDF, JPG or PNG; max 5 MB" (v1.22; until v1.21 also DOCX and 10 MB); not required, so it
  shows no mark (§13.6a). Shown **only to the organizer** (not to a chair or an admin editing). Create: the file is
  uploaded right after the meeting is saved; if that fails the meeting stays saved, a red toast explains why and the
  edit page opens to retry. Edit: the current file (name, size) with "Replace" (upload at once) and "Remove"
  (confirmation), independent of "Save Changes". Client pre-check of extension and size; the backend decides.
- **Fill from the notice (v1.21 part 3, §6.12)** `components/meetings/notice-fill.tsx` (pure mapping `lib/notice-fill.ts`),
  right under the notice file input, for the organizer on create and edit. Once a valid file is chosen in this form, the
  button "নোটিশ থেকে পূরণ করুন" / "Fill from notice" appears; it is hidden for good when the endpoint answers 403 / 404
  (feature unavailable; the SUPER_ADMIN never sees the notice field). The click sends the file to
  `POST /meetings/notice-extract` (`noticeExtractApi`, XMLHttpRequest **without a client time limit** — the server and
  nginx, 180 s, decide); meanwhile the button is disabled, "নোটিশ পড়া হচ্ছে…" / "Reading the notice…" and "বাতিল" /
  "Cancel" (aborts) are shown. If the form already holds the user's writing (title, agenda, venue, chair, participants
  or guests; always on edit — the default date / times of a new meeting do not count), an in-page confirmation comes
  first: "আগের লেখা বদলে নোটিশের তথ্য বসাবেন?" with "বসান" / "বাতিল".
  - **Fill:** title, date, start, end, venue (`room`), agenda — only non-null values; the end follows a start without
    an end (+ the current duration). **Never saved automatically.** Every filled field gets a light yellow background
    (`--color-autofill`) and the small tag "নোটিশ থেকে" / "From notice" in its label until the user edits that field.
  - **Summary box** under the notice field (and the same text in an `aria-live` region): "৫টি ঘর পূরণ হয়েছে। বিতরণ
    তালিকার ১৪ জনের মধ্যে ১১ জন মিলেছে, ২ জন সম্ভাব্য, ১ জন মেলেনি। (পদ্ধতি: নিজস্ব OCR)" (or "পদ্ধতি: AI"; digits
    through `lib/format.ts`), then the warnings in plain language by code (`noticeFill.warnings`, the server's text
    for an unknown code), e.g. AI_FALLBACK and TIME_ASSUMED_AFTERNOON.
  - **Chair:** sure → added to the participants and selected; maybe → a small chooser with the candidates ("… —
    সভাপতি করুন"), "অতিথি হিসেবে যোগ করুন" (v1.22, below) or "বাদ দিন"; unmatched → "অতিথি হিসেবে যোগ করুন" fills name + designation of the guest-officer
    fields (the email is still typed; focus moves there) with the ticked checkbox "এই অতিথি কর্মকর্তাকে সভাপতি করুন" —
    the guest becomes the chair once added.
  - **Participants:** sure → added (no repeats, never the organizer, at most 200); "সম্ভাব্য মিল": each line's raw
    text with up to 3 candidates — a click adds one —, "অতিথি হিসেবে যোগ করুন" / "Add as guest" (v1.22) or "বাদ দিন";
    "মেলেনি": the raw text (group lines also show the reason) with "অতিথি হিসেবে যোগ করুন" (prefills the guest fields)
    or "বাদ দিন".
  - **"অতিথি হিসেবে যোগ করুন" on a "সম্ভাব্য মিল" line (v1.22, owner request 2026-11-29):** for the participants AND the
    chair, next to the candidates and "বাদ দিন". It works like the "মেলেনি" button: it prefills the guest-officer fields
    with the parsed name and designation of the line (v1.24 part 3: the notice text exactly as written as the name,
    designation empty, §6.15), moves the focus to the Email field (the email is still required) and removes the line from
    the "সম্ভাব্য মিল" list (v1.24: the card stays and shows "অতিথি হিসেবে যোগ হয়েছে", §13.23). For the chair it also ticks "এই অতিথি কর্মকর্তাকে সভাপতি করুন" (the guest becomes the chair
    once added) and closes the chair chooser. Tests: `tests/unit/notice-fill.test.ts`, `e2e/v121-notice-fill.spec.ts`.
  - The concurrent-meeting check runs as usual after the fill. The file is still uploaded as the meeting's notice on
    save (create) or at once (edit), as before.
  - **Errors:** 422 or an empty result → "নোটিশ থেকে পড়া যায়নি, হাতে পূরণ করুন।"; 429 → "আজকের সীমা শেষ, কাল আবার চেষ্টা
    করুন।"; other errors → the usual error box. No icons (v1.24: except the review glyphs of §13.23); all text in `messages/bn.ts` + `en.ts` (`noticeFill`).
- **Other attachments (v1.17, §6.11)** `components/meetings/attachments-field.tsx`, lower in the form (below the minutes
  checkbox; v1.21 part 3 moved only the notice field to the top),
  only for the organizer (create, and edit while `canManage`; the chair and admins never see it): "অন্যান্য সংযুক্তি" /
  "Other attachments", a "ফাইলের নাম" / "File name" input, a file picker and "যোগ করুন" / "Add" — enabled only when both
  are valid (`lib/attachments.ts`; v1.22: PDF / JPG / PNG, max 5 MB, hint "PDF, JPG বা PNG; সর্বোচ্চ ৫ MB" / "PDF, JPG or
  PNG; max 5 MB", the notice field's two messages; the minutes page uses the same texts with the file name). The list
  shows name, file name and "বাদ দিন" / "Remove". The profile photo rules (§13.7) are unchanged. At 5 files Add is disabled
  with "সর্বোচ্চ ৫টি সংযুক্তি যোগ করা যায়।" / "You can add up to 5 attachments." No "ঐচ্ছিক" / "optional". Create: the
  list is kept in the form and uploaded right after the meeting (and its notice) is saved, one request each; a failure
  keeps the meeting, shows a red toast and opens the edit page. Edit: Add and Remove are immediate (no confirmation).
- After create/edit/cancel/complete/delete, every cached "meetings", "conflicts", "notifications" and "reports"
  query is refreshed (`lib/invalidate.ts`).

### 13.6a Required fields: one mark for every form (v1.17 part 3, owner decision 2026-11-23)
- **Mark:** every required field shows a red "*" and the small muted word "আবশ্যক" / "Required" right after its
  label ("শিরোনাম * আবশ্যক"); `common.required`. Fields that are not required show **nothing extra**. The words
  "ঐচ্ছিক", "(ঐচ্ছিক)", "optional" and "(optional)" appear in no label, hint or placeholder.
- **One component:** `FieldLabel` in `components/ui/field.tsx` (used by `Field` → `Input` / `Select` / `Textarea`
  and by the file inputs: notice, attachments, minutes upload, photo). The mark sits outside the `<label>` and is
  `aria-hidden` (both the "*" and the word), so the accessible name stays the label text; the control gets
  `aria-required="true"` (and `required`; every form is `noValidate`).
- **From the zod schema:** `requiredFields(schema)` (`lib/required-fields.ts`): a field is required when its own
  schema rejects `""`. Forms pass `required={req.<field>}`, never a hand-written flag (exception: the charge
  designation of the admin officer form, an array row, always required on save, §6.2). "Confirm password" has its
  own `.min(1)` ("Password আবার লিখুন।" / "Enter the password again."); the designation Change Request has
  `designationRequestSchema`.
- **Exception — the two optional sub-sections of the meeting form (owner decision 2026-11-23):** "অতিথি কর্মকর্তা"
  (নাম, পদবি, Email) and "অন্যান্য সংযুক্তি" (ফাইলের নাম, ফাইল) show **no** "*" and no "আবশ্যক" / "Required" and have
  no `aria-required`. Their behaviour is unchanged: "যোগ করুন" / "Add" stays disabled until every field of that
  sub-section is valid (`lib/guest-entry.ts` `guestEntrySchema`, `lib/attachments.ts` `attachmentEntrySchema`), and the
  inline errors (invalid or duplicate Email, wrong file type / size, name too long) still show. Every other required
  field keeps the mark.
- **No notes:** no "* চিহ্নিত ঘর আবশ্যক"-style note at the top of a form and no other separate "আবশ্যক" /
  "(required)" text (the reject-note hint lost its "আবশ্যক।"), so all forms look the same.
- Tests: `tests/unit/required-fields.test.ts`, `tests/unit/required-wording.test.ts` (no "ঐচ্ছিক" / "(optional)"
  in `messages/bn.ts` / `en.ts`), `e2e/v117-required.spec.ts`.

### 13.7 Reports, profile and admin panel (F3)
- **Reports** (`/reports`, "আমার রিপোর্ট"; v1.15, owner decision 2026-11-20): one filter row
  (`components/reports/report-period-bar.tsx`) with the period buttons "আজ / এই সপ্তাহ / এই মাস / এই বছর"
  (en "Today / This week / This month / This year"; the period containing today, `aria-pressed`, the selected one filled
  green), a thin divider, then the reusable date range picker (`components/reports/date-range-filter.tsx`):
  "শুরুর তারিখ" [date] – "শেষ তারিখ" [date] [দেখুন] (en "Start date", "End date", "Apply"). A period button fills both
  dates; "দেখুন" applies a custom range and no period button stays selected (also none for an older period link
  such as `?period=month&date=2026-10-15`). Rules (`lib/report-range.ts`, same as the backend, §6.6): both dates
  required, the end not before the start ("শেষ তারিখ শুরুর তারিখের আগে হতে পারে না।" / "End date cannot be before
  start date."), at most 2 years ("সময়কাল সর্বোচ্চ ২ বছর হতে পারে।"); while broken the message shows under the
  fields and "দেখুন" is disabled. The old tabs, date field and "আগের" / "বর্তমান" / "পরের" are gone; the fiscal year
  was removed in v1.15. The range is shown in Bangla (backend label + first and last day). Summary cards, counts by status, a bar
  chart of meetings per day (per month for a year or a range longer than 62 days; plain HTML bars with a hidden data table,
  no SVG), paginated meeting list. The filters live in the address. "PDF দেখুন" / "View PDF" (v1.17, §13.12) opens the file viewer panel (§13.22),
  which fetches the PDF as a Blob with the same filters, shows "তৈরি হচ্ছে…", then the PDF; its "ডাউনলোড" / "Download"
  saves it under the `Content-Disposition` file name; the backend's message shows in the panel on failure.
- **Profile** (`/profile`): only the fields `PATCH /profile` accepts; mobiles accept Bangla digits and `+880`
  and are sent as `01XXXXXXXXX`; additional charges read-only (v1.16: admin only, §6.2). Photo: preview, client-side
  type/size check (JPEG/PNG/WebP, 2 MB; the server decides), remove with confirmation; the photo is shown next
  to the name in the header. Notification email: current address, request form, "যাচাইয়ের অপেক্ষায়: …" while
  pending. Card "লগইন ও নিরাপত্তা" / "Login & Security" (v1.26 part C) with two sections: "লগইন ইমেইল পরিবর্তন"
  (current login email, new email + current password, "যাচাইয়ের জন্য অপেক্ষমাণ: …" with "আবার পাঠান" / "বাতিল")
  and "পাসওয়ার্ড পরিবর্তন" (voluntary password change). Change requests: designation only (the select shows names
  only, v1.5), history with status and admin note (old login email requests included), cancel a PENDING request.
- **Admin panel** (`/admin/*`): the layout shows the normal 404 page to officers; the backend checks every role
  again. User actions mirror `users/user-policy.ts` (`lib/user-policy.ts`): the SUPER_ADMIN row shows the text
  badge "সুরক্ষিত" and has no actions; nobody can deactivate or demote themselves. Creating an officer never
  shows, asks for or sends a password; the success text is "কর্মকর্তা তৈরি হয়েছে। তিনি অফিসের Default Password দিয়ে
  Login করতে পারবেন।". Editing a designation states that only FUTURE meetings get the new priority. Designations
  and wings can be deleted only when no user has them. Change requests: tabs by status, approve with a
  confirmation, reject with a required reason, own requests show "নিজের অনুরোধ অনুমোদন করা যায় না". The audit log
  shows only the fields that changed (before / after).

### 13.8 Production build and browser security
- `next.config.ts`: `output: "standalone"` (run `node .next/standalone/server.js`, see `README.md` §4); headers
  `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`,
  `Permissions-Policy` (camera, microphone, geolocation, payment … all off), `Cross-Origin-Opener-Policy`.
- `proxy.ts`: `Content-Security-Policy` per request: `default-src 'self'`; scripts and styles only from this
  origin plus Next.js' own inline ones carrying a fresh nonce; `img-src 'self' blob: data:`; `frame-src blob:` (v1.17,
  only for the file viewer panel's PDF iframe, §13.22);
  `frame-ancestors 'none'`; `object-src 'none'`; `form-action 'self'`. Every page is rendered per request for
  that. Development additionally allows `'unsafe-eval'` (React debugging) and inline styles (dev overlay).
- In production nginx serves one domain: `/api/v1` and `/uploads` go to the backend, everything else to the
  frontend.

### 13.9 End-to-end tests (Playwright)
Real browser against the real backend (`MAIL_DRY_RUN=true`), only with test accounts ending in `@example.com`
(created by the setup through the admin API; one of them, `e2e-admin@example.com`, is an ADMIN). Suites: auth
(incl. session expiry), dashboard, meetings and conflicts, reports + PDF download, profile + photo upload,
admin (create officer → login with the default password, SUPER_ADMIN protection, designation change request
approved, officers get 404), accessibility (labels, modal keyboard handling, offline message, 404), the two header icons (badge, menus) and "no
icons" on every page including the admin panel.
Since v1.5 the suite runs in **Chromium and WebKit** (projects in `playwright.config.ts`) and adds
`guests.spec.ts`, `priority-hidden.spec.ts` and `webkit-font.spec.ts`. `@playwright/test` is pinned to
**1.61.1**: on macOS 14 Playwright only has a frozen WebKit build (2251) and 1.62+ can no longer open pages in
it ("Unknown setting: PushAPIEnabled"). The pin can go after a macOS upgrade (15+). The WebKit screenshot
baseline is per platform (`*-webkit-darwin.png`).

### 13.10 Fonts: Bangla in NikoshBAN, English in Times New Roman (owner decisions 2026-11-14 and 2026-11-15)
NikoshBAN, the Bangladesh government's standard Bangla font, is used for Bangla everywhere (until 2026-11-15:
Nikosh; before that Hind Siliguri on the web and Noto Sans Bengali in PDFs). English text (Latin letters and
ASCII digits) is shown in Times New Roman.

| Font | Used for | Where it comes from | Licence |
|---|---|---|---|
| NikoshBAN | Bangla, everywhere | `frontend/app/fonts/NikoshBAN.ttf` and `backend/assets/fonts/NikoshBAN.ttf` (same file), each with `LICENSE-NikoshBAN.txt` | CC BY-NC-ND 3.0 (Bangladesh Election Commission) |
| Times New Roman | English on web pages and in mails | **the user's computer** (a licensed Microsoft font: never bundled) | — |
| Tinos (Regular, Bold) | English in PDF reports (the server has no Times New Roman); metric-compatible with it | `backend/assets/fonts/Tinos-Regular.ttf`, `Tinos-Bold.ttf`, `LICENSE-Tinos.txt` | SIL OFL 1.1 (version 1.340; older releases were Apache 2.0) |

| Kohinoor Bangla | Bangla in **WebKit** (Safari, every iOS browser), v1.5 | the user's Apple system (`local()`, never bundled) | — |
| Noto Sans Bengali (variable) | Bangla in WebKit when Kohinoor is missing, v1.5 | `frontend/app/fonts/NotoSansBengali.ttf` + `LICENSE-NotoSansBengali.txt` | SIL OFL 1.1 |

The files under `frontend/app/fonts/` and `backend/assets/fonts/` **must be deployed with the app**.

- **WebKit (v1.5, owner decision 2026-11-16).** Diagnosis with screenshots in Chromium and WebKit (CoreText)
  of "সময়", "প্রলয়", "নিয়ম" in both forms: Chromium draws NikoshBAN's precomposed U+09DF with a detached dot
  and YA + NUKTA correctly; WebKit is the exact opposite (YA + NUKTA detached, U+09DF correct). Kohinoor
  Bangla and Noto Sans Bengali draw YA + NUKTA correctly in WebKit. `normalizeBangla()` and the
  unicode-range are correct, so no single stored text form works in both engines: the cause is NikoshBAN's
  shaping in WebKit. The font file is not changed (CC BY-NC-ND). Instead the root layout reads the
  User-Agent on the server (`lib/engine.ts`: Safari and every browser on iPhone/iPad = WebKit; anything with
  `Chrome/`/`Chromium/` and Firefox = other) and renders `<html data-engine="webkit">` (no flash, nothing
  for the CSP). For that attribute `--font-sans` is "Kohinoor Bangla Local" (`local()` faces in
  `globals.css`, regular / semibold / bold), then Noto Sans Bengali (`next/font/local`, `preload: false`), both
  with the NikoshBAN unicode-range, then Times New Roman. PDFs (Chromium) are unchanged.

- **NikoshBAN vs Nikosh (owner decision 2026-11-15):** the Bangla letters, conjuncts, layout tables and
  metrics of the two fonts are identical. The only difference: NikoshBAN draws the ASCII digits 0–9 with
  Bangla-looking shapes. The owner chose NikoshBAN **for Bangla characters only**: because of the
  `unicode-range` below, typed digits 0–9 always come from Times New Roman / Tinos and look like English
  digits, so the digit rule (§13.11) is unchanged. Nothing changes visually compared with Nikosh.
- **NikoshBAN file:** the original 2008 file is rejected by browsers (its `name` table is larger than the
  format allows: "OTS parsing error"). The committed file has **only its `name` table rewritten** by
  `backend/scripts/repair-nikosh-name-table.ts` (works for Nikosh and NikoshBAN); glyphs and layout tables are
  byte-identical. The full licence text moved from the name table to `LICENSE-NikoshBAN.txt`.
- **Web:** `app/layout.tsx` loads NikoshBAN with `next/font/local` (served from this origin, so `font-src 'self'`
  in the CSP is enough; no external font request).
  - `unicode-range: U+0980-09FF, U+0964-0965, U+200C-200D` (the Bengali block incl. ৳, danda / double danda,
    zero-width joiners): Latin letters and digits are **not** taken from NikoshBAN.
  - Font stack (`globals.css`): NikoshBAN, "Times New Roman", Times, "Liberation Serif", Tinos, serif. On a
    computer without Times New Roman the next installed one is used.
  - Sizes (v1.8, §13.16): the base size is 16 px, and the Bangla fonts are enlarged with `size-adjust` so Bangla and
    English words look the same size side by side: NikoshBAN 127%, and in WebKit Kohinoor Bangla 111% and Noto Sans
    Bengali 115% (measured to match NikoshBAN). Body text line height 1.6, headings 1.3.
  - NikoshBAN has one weight (400). Bangla headings use the browser's synthesised bold.
- **PDF reports:** `report-template.ts` embeds NikoshBAN (same `unicode-range`, `size-adjust: 112%`) and Tinos
  regular + bold as base64 `data:` URLs; base size 12 pt (v1.14); nothing is fetched. `nest build` copies `assets/fonts`
  to `dist/assets/fonts` (`nest-cli.json`); in development the files are read from `backend/assets/fonts`.
- **Mail:** mail clients only use installed fonts and know no `unicode-range`. The template's `font-family` is
  `'Times New Roman',Times,'NikoshBAN','Nikosh','SolaimanLipi','Kalpurush','Noto Sans Bengali','Vrinda',serif`:
  Times comes first because it has no Bangla characters, so English and the digits 0–9 are drawn in Times and
  Bangla falls through to NikoshBAN (with NikoshBAN first, English would use its Latin letters and 0–9 would
  look Bangla).

### 13.11 Digits: Bangla for system numbers, user text as typed (owner decision 2026-11-14)
- **Numbers the system generates** are shown in Bangla digits: dates, times, counts, totals, durations, page
  numbers, priorities, pagination ("পাতা ২ / ৫"), the unread badge.
- **Text entered by users is shown exactly as typed**, digits included: meeting title, room, agenda, notes,
  cancel reason, names, designation remarks, designation and wing names, additional charges, review notes. A
  title "Review v2.1 (Room 501)" stays "Review v2.1 (Room 501)" on every page, in the PDF reports and in mails.
- Stored values are never changed for display purposes. Only input that the backend defines as a number is
  normalised on save (mobile numbers and priorities accept Bangla digits and are stored in ASCII digits, §6.2).
- Where it is implemented:
  - frontend: only `lib/format.ts` produces Bangla digits (`formatNumber`, the date and time helpers); user
    text is rendered without any conversion;
  - PDF (v1.14): `schedule-format.ts` builds the dates and times in Bangla digits, page numbers use the CSS
    `bengali` counter; titles, names, designations, wings and venues are printed unchanged;
  - mail and bell notifications: dates come from `meeting-format.ts` (Bangla locale); titles and other user text
    are inserted unchanged.
- Tests: `report-template.spec.ts`, `mail-templates.spec.ts`, `frontend/e2e/digits.spec.ts`.

### 13.12 Wording: common office words in English (owner decisions 2026-11-15, revised for v1.2 and v1.3)
Some Bangla translations sounded unnatural. Words that office staff normally say in English are written in
English (Latin script); everything else stays Bangla.

- **English:** the words in the list below, as labels, buttons, tabs, menu items, badges and column titles.
- **Bangla:** সভা, সভাপতি, আয়োজক, আলোচ্যসূচি, স্থান (v1.9, was কক্ষ), কার্যবিবরণী, অগ্রাধিকার, পদবি, উইং, কনকারেন্ট সভা, কর্মকর্তা, অতিথি কর্মকর্তা, and all full
  sentences, help texts, confirmations and error messages. Inside such a sentence the listed nouns are still
  written in English ("Password দিন।", "কোনো Notification নেই।"), with the Bangla ending after a hyphen
  ("Email-এর Link", "Session-এর মেয়াদ"). Verbs inside sentences stay Bangla ("সংরক্ষণ করা যাবে না").
- **Buttons are either fully English or fully Bangla** — no half-Bangla verb phrases such as "Admin করুন".
  English buttons: "Save", "Edit", "Delete", "Cancel", "Approve", "Reject", "Activate", "Deactivate", "Make Admin",
  "Remove Admin", "Reset to Default Password", "Send Request", "Cancel Request", "Upload Photo", "Change Password",
  "Send Reset Link", "Send Verification Link", "Request New Link", "Go to Dashboard", "Back to Login".
  Bangla buttons stay Bangla: "সভা বাতিল করুন", "সম্পন্ন করুন", "সভা তৈরি করুন", "ফিরে যান", "আবার চেষ্টা করুন", "বন্ধ করুন".
- **Mixed labels and titles:** only the listed word changes ("Pending কনকারেন্ট সভা", "আজকের Summary", "নাম দিয়ে Search করুন",
  "Resolved: <date>"). Page titles of edit forms stay Bangla: "সভা সম্পাদনা", "কর্মকর্তা সম্পাদনা".
- **Capitals:** labels of one or two words in Title Case ("Save", "Email Queue", "Change Request"); longer action
  phrases start with one capital ("Mark all as read").
- **One term per concept** everywhere: web pages, PDF reports, mails, bell notifications and backend messages.
- **Stay Bangla:** the meeting statuses চলমান / সম্পন্ন / বাতিল (SCHEDULED is "চলমান" / en "Pending" since v1.15, owner decision 2026-11-20; same word as the dashboard filter, §13.20) (and the meeting action "সভা বাতিল করুন"), লোড হচ্ছে…,
  আবার চেষ্টা করুন, বন্ধ করুন, দেখুন / লুকান, হ্যাঁ / না, সব. The PDF title is "বাংলাদেশ পরিসংখ্যান ব্যুরো — … কর্মসূচি" (v1.14; before: "সভা প্রতিবেদন").
- Names stored in the database (for example the seeded account name "সুপার অ্যাডমিন") are data, not labels.
- **PDF buttons (v1.17, owner decision 2026-11-23; v1.16 before):** every report PDF button on the site (আমার রিপোর্ট,
  অফিস রিপোর্ট, any future one) is ONE button that opens the file viewer panel (§13.22) and uses ONE shared key,
  `common.viewPdf`: bn "PDF দেখুন", en "View PDF" (v1.16: `common.downloadPdf` "PDF ডাউনলোড" / "Download PDF", gone).
  `components/reports/report-parts.tsx` `PdfViewButton` has no own label; test `tests/unit/pdf-label.test.ts`.
- **File viewer words (v1.17, §13.22):** "দেখুন" / "View", "ডাউনলোড" / "Download" (Bangla in the Bangla UI, unlike the
  v1.2 word list), "নোটিশ দেখুন" / "View notice", "নোটিশ ডাউনলোড" / "Download notice", "কার্যবিবরণী দেখুন" / "View minutes";
  the panel's close button says "বন্ধ করুন" / "Close" (owner decision 2026-12-05, v1.25; v1.17–v1.24 it said "Close"
  in both languages). Keys `fileViewer.*`,
  `rowMenu.viewNotice`, `rowMenu.downloadNotice`, `rowMenu.viewMinutes` (`rowMenu.notice`, `decisions.view` and
  `decisions.download` are gone).
- **Exception, three-dot row menu (owner decision 2026-11-20, §13.18), Bangla mode only:** "বিস্তারিত দেখুন"
  (en "View details"), "কার্যবিবরণী আপলোড" (en "Upload minutes"), "বাতিল করুন" (en "Cancel"); "Edit" stays; the notice
  item became "নোটিশ দেখুন" / "নোটিশ ডাউনলোড" in v1.17. These live in their own keys `rowMenu.*`; every other Edit / Cancel / View button keeps its word.
  Meeting notes are "নোট" / "Notes" everywhere (was "নোট / কার্যবিবরণী"): the complete-meeting form field
  (`meetingDetail.notesLabel`) and the detail-page card (`meetingDetail.notes`).
- **Bangla navigation (v1.3): sidebar menu, page headings, profile, login and logout are Bangla; other buttons
  and statuses stay as in v1.2.**
  - Main menu (same order): ড্যাশবোর্ড, সভা, কনকারেন্ট সভা, সভা কার্যবিবরণী (v1.11, renamed v1.13; en "Meeting minutes"),
    রিপোর্ট, প্রোফাইল, অ্যাডমিন. The calendar "ক্যালেন্ডার" / "Calendar" was removed in v1.15 (page `/calendar`,
    `components/calendar/`, its texts, the `listAll` helper and the `useNow` hook; `/calendar` shows the 404 page).
  - Admin menu: সারসংক্ষেপ, কর্মকর্তা, পদবি, উইং, পরিবর্তনের অনুরোধ, সকল সভা, সকল কনকারেন্ট সভা, অফিস রিপোর্ট, ইমেইল সারি, অডিট লগ.
- **v1.5 (owner decision 2026-11-16):** the old Bangla word for "conflict" is gone everywhere (UI, mails,
  notifications, PDFs, backend messages, Swagger, tests). The time clash is "সময় কনফ্লিক্ট"; everything else
  is "কনকারেন্ট সভা" ("Pending কনকারেন্ট সভা", "সকল কনকারেন্ট সভা", "কনকারেন্ট সভা যাচাই"), phrased so "সভা" is
  never doubled. Guests are "অতিথি কর্মকর্তা". Guards: `backend/src/common/utils/wording.spec.ts` scans every
  git-tracked text file; the frontend ESLint config has a `no-restricted-syntax` rule for UI strings.
- **v1.18 (owner decision 2026-11-23): "কনকারেন্ট সভা" / "Concurrent meetings".** The v1.5 Bangla term (the Bangla
  word for "duplicate" + "সভা") and the English "Duplicate meeting(s)" are replaced in every user-visible text: sidebar,
  page titles, admin menu "সকল কনকারেন্ট সভা" / "All concurrent meetings", form panel "কনকারেন্ট সভা যাচাই" /
  "Concurrent meetings check", tabs, empty states, badges, notifications, Swagger. "সময় কনফ্লিক্ট" / "Time conflict"
  is unchanged; "সভা" is never doubled. Code identifiers, routes (`/conflicts`) and DB names (`meeting_conflicts`)
  stay. Guards: `wording.spec.ts` fails on the old Bangla term in any tracked file and on the old English term in
  the message files, backend messages / controllers / DTOs, `docs/openapi.json`, `docs/API.md` and
  `frontend/lib/api-schema.ts`; the frontend ESLint rule forbids both in UI strings.
  - Each page heading (and browser-tab title) uses the same word as its menu item. Menu names for screen readers:
    "প্রধান মেনু", "অ্যাডমিন মেনু"; the phone menu button "মেনু".
  - Header profile menu: "প্রোফাইল" and "লগআউট"; the profile page heading "প্রোফাইল".
  - Login page: heading "লগইন", button "লগইন করুন", link "লগইন পাতায় ফিরে যান".
  - Everywhere else the v1.2 words stay: Save, Edit, Delete, Cancel, Approve / Reject, Activate / Deactivate,
    Send Request, Mark all as read, all statuses, labels, search placeholders, and the English words
    inside sentences ("আবার Login করুন", "Dashboard", "Change Request", "Email Queue" in help texts and messages).

Final word list:

| Before | Now |
|---|---|
| লগইন / লগইন করুন (button) | Login |
| লগআউট | Logout |
| পাসওয়ার্ড | Password |
| ডিফল্ট / ডিফল্ট পাসওয়ার্ড | Default / Default Password |
| ইমেইল | Email |
| প্রোফাইল | Profile |
| ড্যাশবোর্ড | Dashboard |
| নোটিফিকেশন | Notification |
| অ্যাডমিন / সুপার অ্যাডমিন | Admin / Super Admin |
| অপঠিত | Unread |
| সব পড়া হয়েছে | Mark all as read |
| অমীমাংসিত / মীমাংসিত (conflicts) | Pending / Resolved |
| v1.5 Bangla "duplicate" + সভা (v1.18) | কনকারেন্ট সভা (stays Bangla; en "Concurrent meetings") |
| অপেক্ষমাণ / অনুমোদিত / প্রত্যাখ্যাত / বাতিল (change requests) | Pending / Approved / Rejected / Cancelled |
| অপেক্ষমাণ / পাঠানো হয়েছে / ব্যর্থ (email queue) | Pending / Sent / Failed |
| সক্রিয় / নিষ্ক্রিয় (status) | Active / Inactive |
| সক্রিয় করুন / নিষ্ক্রিয় করুন (button) | Activate / Deactivate |
| অ্যাডমিন করুন / অ্যাডমিন থেকে সরান | Make Admin / Remove Admin |
| পাসওয়ার্ড ডিফল্টে ফেরত নিন | Reset to Default Password |
| অনুমোদন করুন / প্রত্যাখ্যান করুন (button) | Approve / Reject |
| বাতিল (dialog button) | Cancel |
| পরিবর্তনের অনুরোধ পাঠান / বাতিল করুন | Send Request / Cancel Request |
| সংরক্ষণ করুন (button) | Save (also "Save Changes", "Save Password", "Saving…") |
| সম্পাদনা (button) | Edit |
| মুছুন / মুছে ফেলুন (button) | Delete ("Delete Permanently") |
| খুঁজুন | Search ("নাম দিয়ে Search করুন", "নাম বা Email দিয়ে Search করুন") |
| আপলোড | Upload ("Upload Photo", "Uploading…") |
| ডাউনলোড | Download |
| ফিল্টার / ফিল্টার মুছুন | Filter / Clear Filter |
| সারসংক্ষেপ | Summary |
| ইমেইল সারি | Email Queue |
| অডিট লগ | Audit Log |
| পরিবর্তনের অনুরোধ (designation, needs admin approval; login email until v1.25) | Change Request |
| রিপোর্ট / অফিস রিপোর্ট (menu, titles, buttons) | Report / Office Report |
| ব্যবহারকারী | কর্মকর্তা |
| মেনু, লিংক, রিসেট, মোবাইল, ফোন, ফ্যাক্স, অনলাইন, সেশন | Menu, Link, Reset, Mobile, Phone, Fax, Online, Session |

The request to change one's own notification email is not a "Change Request" (no admin approval); it stays
"Notification Email পরিবর্তনের অনুরোধ". The same holds for the login email since v1.26 part C ("লগইন ইমেইল পরিবর্তন").

### 13.13 Bangla nukta letters: one stored form (owner decision 2026-11-15)
The fonts (NikoshBAN / Nikosh) draw some Unicode forms of য়, ড় and ঢ় with the nukta dot detached.
Checked with fonttools, HarfBuzz and screenshots in Chromium and Firefox (the PDF is printed by Chromium):

| Letter | Stored and shown | Drawn broken (never stored) |
|---|---|---|
| ড় | precomposed U+09DC | U+09A1 + U+09BC |
| ঢ় | precomposed U+09DD | U+09A2 + U+09BC |
| য় | U+09AF + U+09BC (the shaper joins the pair into the font's য় glyph) | precomposed U+09DF |

- **Why not "always precomposed":** for য় the browsers' shaper (HarfBuzz) splits U+09DF again and draws the
  dot detached, while it joins U+09AF + U+09BC into the correct glyph. For ড় / ঢ় it is the other way round.
- **Never NFC:** Unicode NFC turns U+09DC / U+09DD into the broken pairs (they are composition exclusions), so
  no code may call `normalize("NFC")` on Bangla text.
- **One helper, same rule on both sides:** `normalizeBangla()` in `backend/src/common/utils/bangla.ts` and
  `frontend/lib/bangla.ts` (U+09DF → U+09AF U+09BC, U+09A1 U+09BC → U+09DC, U+09A2 U+09BC → U+09DD; idempotent).
  The letters are built from code points in code, never typed literally.
- **Incoming data:** the global `BanglaTextPipe` (before the ValidationPipe) normalises every string in request
  bodies and query strings, so stored text and search text always match. Values under keys containing
  `password`, `token` or `secret` are never changed. The frontend API client applies the same helper.
- **Seed / CSV:** every cell of `officers.csv` is normalised when it is read.
- **Existing data:** migration `NormalizeBanglaNukta1794400000000` converts every `text`, `varchar` and `jsonb`
  column in place (idempotent; only rows with a broken form are updated).
- **Source files:** `bangla-source.spec.ts` (backend unit tests) fails if any source, test or doc file contains
  U+09DF, U+09A1 U+09BC or U+09A2 U+09BC.

### 13.14 UI language: English and Bangla (v1.6)
- **Two UI languages.** English is the default; a text-only button in the header (and on the public pages)
  switches to Bangla and back. It shows the other language in its own script ("বাংলা" / "English"), no icon.
  The choice is kept per browser in the `lang` cookie (`en` | `bn`, one year, `SameSite=Lax`, `Secure` on https);
  unknown values fall back to `en`. The root layout reads the cookie on the server, so the first HTML is
  already in the right language (`<html lang>` follows it). Switching keeps the session and unsaved form input.
- **UI texts** live in `frontend/messages/en.ts` and `frontend/messages/bn.ts` with exactly the same keys
  (unit test). `en.ts` contains no Bangla characters (unit test + `wording.spec.ts`).
- **English wording (owner decision 2026-11-17).** In English UI texts and English API messages the chair is
  "President" ("Presided by" where a phrase is needed; "No president selected") and the agenda is "Description"
  (form label "Description of the meeting"; "No description given."). Bangla stays সভাপতি and আলোচ্যসূচি.
  v1.9: the room field is "Venue" ("No venue given"; Bangla "স্থান", "স্থান উল্লেখ নেই").
  v1.18: overlapping meetings that share an officer are "Concurrent meetings" ("Concurrent meeting", "All
  concurrent meetings", "Concurrent meetings check"); Bangla "কনকারেন্ট সভা". The time clash stays "Time conflict" /
  "সময় কনফ্লিক্ট".
  Code, API fields, keys and enums keep their names (`chair`, `chairId`, `CHAIR`, `agenda`).
- **Numbers and dates** still come only from `lib/format.ts`: Bangla digits and month names in Bangla (§13.11),
  Latin digits and English names in English; always on the Asia/Dhaka clock. User text is shown as typed.
- **API messages.** `lib/api.ts` sends `Accept-Language: en | bn` and `X-Lang: en | bn` from the cookie on every
  call (`X-Lang` wins: WebKit/Safari replaces a script's Accept-Language with the browser language). The backend
  answers error and success `message` texts in that language; without the header (old clients, Swagger) they
  are Bangla. Every message has a stable `code` from `backend/src/common/i18n/message-catalog.ts` (same in both
  languages); validation lists also carry `codes`, one per message; text outside the catalog keeps its wording
  and gets `HTTP_<status>`. Translation happens in one place: `AllExceptionsFilter` (errors) and
  `MessageLanguageInterceptor` (a success body's top-level `message`). Data typed by users is never translated.
  `message-catalog.spec.ts` fails if any Bangla message in the message files, DTO validators or thrown
  exceptions is missing from the catalog.
- **Hidden meeting titles.** Where a title is hidden from the viewer (§6.4), the API also sends
  `titleHidden: true`; the frontend shows its own text ("Another meeting" / "অন্য একটি সভা").
- **Always Bangla:** PDF reports, emails and bell notifications, whatever the request language is
  (`test/language.e2e-spec.ts`).
- **Test-only rate-limit reset.** `POST /api/v1/test-hooks/reset-throttle` (ADMIN, not in Swagger) empties the
  in-memory rate-limit counters so repeated Playwright runs do not wait. The module is loaded only with
  `NODE_ENV=test`, or `E2E_TEST_HOOKS=true` outside production; with `NODE_ENV=production` it is never loaded,
  the app refuses to start with `E2E_TEST_HOOKS=true`, and the controller checks again (`test-hooks.guard.spec.ts`).
- **Tests:** backend `message-catalog.spec.ts`, `localize.spec.ts`, `test/language.e2e-spec.ts`; frontend
  `npm test` (Vitest: `tests/unit/format.test.ts`, `tests/unit/messages.test.ts`) and
  `e2e/language.spec.ts`. The older Playwright specs run with `lang=bn` (set by `global-setup.ts`).

### 13.15 Officer, designation and wing names in the UI language (v1.7)
- **Data:** the existing columns are used; nothing new was added. `users.nameBn` / `users.nameEn`,
  `designations.nameBn` / `designations.nameEn` and `wings.nameBn` / `wings.nameEn` are all `NOT NULL` (users also
  have `organizationBn` / `organizationEn`). On 2026-11-16 every English value in the development database was filled
  (0 empty), so no migration and no "English name missing" admin filter were needed.
- **One approach — the API sends both, the frontend picks.** Every response that names an officer, designation or
  wing carries the Bangla and the English value (`nameBn` + `nameEn`, or `…Bn` + `…En` pairs such as
  `organizerNameBn` / `organizerNameEn`, `designationBn` / `designationEn`, `organizerDesignation` /
  `organizerDesignationEn`). `X-Lang` / `Accept-Language` never change data, only messages (§13.14).
- **Display rule** (`frontend/lib/display-name.ts`, hook `useNames()`; v1.9: the organizer of a meeting is shown
  as their wing on user pages, §13.17): English UI → the English value if it has
  text, else the Bangla one; Bangla UI → the Bangla value. Used for the header (Welcome, user menu), dashboard,
  Admin officers list / detail / form and its filters, designations and wings pages, participant and chair pickers,
  meeting list and detail, concurrent meetings pages, profile, change requests, audit log and the report pages.
  Pages that edit names (designations and wings admin, officer form, profile) still show both values.
- **Search** matches both names: `GET /users` and `GET /users/directory` search `nameBn` and `nameEn` (ILIKE).
- **Always Bangla:** PDF reports, emails, bell notification texts and audit texts use the Bangla values
  (`report-template.spec.ts`, `meeting-notifier.service.spec.ts`, `test/language.e2e-spec.ts`). Guest officers'
  names and designations and meeting titles stay exactly as typed (a guest chair's name is the same in both fields).
- **Editing:** both values are required on create (officer, designation, wing). An English value must be Latin
  text — at least one Latin letter and no Bangla character (`IsEnglishName()` in
  `backend/src/common/validators/english-name.ts`, message code `NAME_EN_LATIN`; the same pattern in
  `frontend/lib/schemas.ts`). Bangla values go through `normalizeBangla()` (§13.13) on both sides.
- **Tests:** frontend `tests/unit/display-name.test.ts` (English present, English fallback, Bangla) and
  `e2e/names.spec.ts` (Chromium + WebKit); backend `english-name.spec.ts` and the e2e checks above.

### 13.16 Visual polish: theme tokens, logo, readability (v1.8)
Simple and calm ("medium CSS"): no gradients, no heavy shadows (only `shadow-md` on floating menus, dialogs and
toasts), no animation beyond short colour transitions on hover / focus, and no icons (§13.5). v1.24 exception (owner
decision 2026-12-02, §13.23): the officer "add" buttons lift by 1 px with `shadow-md` on hover / focus.
- **Theme tokens** (`frontend/app/globals.css`, light theme only):

  | Token | Value | Use |
  |---|---|---|
  | `--color-primary` / `brand-700` | `#016b4f` | primary buttons, active menu, links, focus ring |
  | `--color-primary-hover` / `brand-800` | `#01563f` | hover of the primary colour |
  | `--color-primary-tint` / `brand-50` | `#f4f8f6` | page background, active rows |
  | `--color-danger` / `red-500` | `#e8323f` | accent only: borders and markers of danger / errors |
  | `--color-danger-fill` / `red-600` | `#c8202d` | danger buttons (white text) |
  | `--color-danger-text` / `red-700` | `#b01c28` | error text |
  | `--color-text` / `slate-800`, `slate-900` | `#1f2937` | text |
  | `--color-text-muted` / `slate-500`, `slate-600` | `#4b5563` | muted text — the lightest text colour allowed |
  | `--color-border` / `slate-200` | `#e5e7eb` | card and table lines |
  | `--color-input-border` | `#868d98` | form control borders (3:1) |
  | `--color-placeholder` | `#6b7280` | input placeholders |

  The Tailwind `brand-*`, `slate-*` and `red-*` scales are remapped onto these values, so components keep their
  classes. `#e8323f` reaches only 4.2:1 on white, so it is never used for text or as a button fill behind text: error
  text and danger buttons use the darker reds above. `tests/unit/contrast.test.ts` reads `globals.css` and checks every
  text pair (≥ 4.5:1) and form border / focus ring (≥ 3:1), and that no component uses a lighter text colour.
- **Logo** (`frontend/public/brand/bbs-logo.png`, `components/layout/brand.tsx`), only in these places:
  - login, forgot-password and reset-password pages: centred above the form, 96 px, with the office name and the
    app name under it (not on set-password or verify-email);
  - the app header: 36 px, next to the app name, linking to the dashboard (on phones below 420 px only the logo
    shows; the app name stays for screen readers).
  Never in PDF reports, emails or any other page. Rendered with `getImageProps()` from `next/image` (optimised
  `srcset`, width and height set, eager loading, high fetch priority on login) but without next/image's inline
  `style` attribute, which the production CSP (`style-src` with a nonce) would block; `img-src 'self'` covers the
  image. Alt text: "Bangladesh Bureau of Statistics logo" / "বাংলাদেশ পরিসংখ্যান ব্যুরোর লোগো". `e2e/no-icons.spec.ts`
  fails for a logo anywhere else.
- **Readability:** base 16 px, nothing below 14 px (Tailwind `xs` = 14 px, `sm` = 15 px); page title (2xl, 26 px) >
  section / card title (lg, 18 px) > body. Bangla fonts sized to match Times New Roman (§13.10).
  - Forms: labels above inputs, "(required)" marked the same way everywhere, inputs 40 px tall (44 px on phones),
    a visible focus ring in the primary green, error text in red under the field (text, never colour alone).
  - Buttons: primary (filled green), secondary (outlined), danger (filled red), ghost (text only); the same height
    and padding everywhere: 40 px (`sm` 36 px) from 640 px up, at least 44 px on phones.
  - Tables: light header background, comfortable padding, subtle row hover, wrapping text; wide tables keep a
    minimum width of 56 rem and scroll horizontally inside their card on phones (`narrow` for small tables).
  - Cards: white, 1 px light border, 8 px radius, no shadow. Badges: soft background with dark text in every tone.
    The green / amber / red conflict panels keep their meaning with soft backgrounds.
- **Phones (v1.27):** no page is wider than the screen at 360 px (`e2e/v127-mobile-overflow.spec.ts`, Chromium as an
  Android phone and WebKit as an iPhone; `MOBILE_ALL_WIDTHS=1` adds 390 and 412 px). Every grid that gets columns from
  `sm:`/`md:`/`lg:` up has `grid-cols-1` below; `Field` and the shared controls are `min-w-0`; popups stay inside the
  screen.
- **Review screenshots:** `npx playwright test -c playwright.screenshots.config.ts` with `SHOTS=<label>` saves the key
  pages (English and Bangla, 1440 px and 390 px, Chromium and WebKit) to `frontend/screenshots/<label>/`
  (git-ignored).

### 13.17 Organizer shown as wing; venue required (v1.9, owner decisions 2026-11-17)
**A. Organizer displayed as the wing.**
- Wherever the organizer of a meeting is **displayed** on user pages, the organizer's **current** wing is shown
  instead of their name and designation (no snapshot: a wing change shows at once). Without a wing: their
  designation. The column / label text stays "আয়োজক" / "Organizer".
  - Frontend (`nameHelpers().organizer` / `organizerFrom` in `lib/display-name.ts`, unit-tested): dashboard
    tables, my meetings list (`/meetings`), meeting detail (organizer row and the concurrent meetings listed there),
    the concurrent meetings page (`/conflicts`), the live conflict panel in the meeting form and my report page.
    English UI → the wing's English name (Bangla when empty); Bangla UI → the Bangla name.
  - Always Bangla (`organizerLabelBn()` in `backend/src/modules/meetings/meeting-format.ts`): report PDFs (personal
    and office), every meeting mail and bell notification ("আয়োজক: <উইং>"), guest officers' mails.
  - Unchanged: notices are still **delivered** to the organizer person as before; audit logs and admin pages
    (`/admin/meetings`, `/admin/conflicts`, top organizers) keep the real person (v1.10: the `/admin/reports` meeting
    table shows the wing, like its PDF); the meeting form's
    chair select still lists the organizer by name; the conflict notice text (§6.4) is unchanged.
- API: the organizer's current wing is returned next to the person — `organizer.wing` (`{ id, nameBn, nameEn }` or
  null) in meeting summaries and details, `organizerWing` / `organizerWingEn` in conflict meeting refs,
  `organizer.wing` / `organizer.wingEn` in 409 clashes and check-conflicts, `organizerWingBn` / `organizerWingEn`
  in report meeting rows. The existing name and designation fields stay.

**B. "কক্ষ" → "স্থান", required.**
- All user-visible text: "কক্ষ" → "স্থান", "Room" → "Venue", "কক্ষ উল্লেখ নেই" → "স্থান উল্লেখ নেই" (form label,
  table headers, detail, reports and PDF, mails, notifications, validation messages). Code keeps `room` (DB column,
  API field, message codes `ROOM_*`).
- Required on create and edit, in the form (`lib/schemas.ts`) and the API (`CreateMeetingDto` / `UpdateMeetingDto`):
  trimmed, not empty, at most 100 characters; one message per problem: "স্থান লিখতে হবে।" / "Venue is required."
  (`ROOM_REQUIRED`), "স্থান সর্বোচ্চ ১০০ অক্ষরের হতে পারে।" (`ROOM_TOO_LONG`). Placeholder: "যেমন: সম্মেলন কক্ষ
  (কক্ষ নং ৫০১) অথবা অনলাইন" / "e.g. Conference room (Room 501) or Online".
  - `PATCH`: `room` may be left out (kept); `null` / empty is rejected. A meeting stored without a venue (before v1.9)
    cannot be edited until one is given (`400 স্থান লিখতে হবে।`); cancel and complete are not edits and still work.
  - `POST /meetings/check-conflicts` does not need a venue (it is not part of the check).
- Meetings without a venue stay valid: they load everywhere (list, detail, reports, PDF) and show "স্থান উল্লেখ নেই"
  (mails: "স্থান: স্থান উল্লেখ নেই"; bell notices: the line "স্থান উল্লেখ নেই").
- **Tests:** backend `meeting-format.spec.ts`, `dto/meeting-input.dto.spec.ts`, `meeting-notifier.service.spec.ts`,
  `report-template.spec.ts`, `test/meetings-v19.e2e-spec.ts` (wing + designation fallback + current wing,
  conflicts, 409, reports, venue on create / edit / old meetings, English message); frontend
  `tests/unit/display-name.test.ts`, `e2e/v19.spec.ts` and the updated `meetings`, `guests` specs.

### 13.18 Three-dot row menu (v1.10, owner decisions 2026-11-17)
- Every meeting row ends with a "⋮" button (`components/meetings/meeting-row-menu.tsx`): dashboard and my
  meetings list (table and phone cards), `/admin/meetings`, the report pages (`/reports`, `/admin/reports`) and both
  meetings of every concurrent meetings card (`/conflicts`, `/admin/conflicts`; no menu for a meeting whose title is
  hidden from the viewer).
- The only symbol allowed outside the header (§13.5): the glyph is `aria-hidden` inside a button with
  `aria-label` "More actions" / "আরও অপশন", `aria-haspopup="menu"`, `aria-expanded`. Menu-button keyboard pattern
  (Enter / Space / Arrow keys open it, arrows / Home / End move, Escape closes and returns focus, Tab closes);
  a click or tap outside closes it. The menu is `position: fixed` (never clipped by a table's scroll box), opens
  upwards near the bottom edge, follows the button on scroll. Buttons are 44 px on phones.
- Items (action words in English, except the Bangla-mode menu words of 2026-11-20 in §13.12; rules in `lib/row-actions.ts`, unit-tested):
  "View details" (everyone who sees the row); the notice item (v1.13, replaces "Export PDF": everyone who sees the
  row, **only when an uploaded notice exists** (`hasNotice`), also for cancelled meetings) — v1.17, by `noticeMime`:
  PDF or image → "নোটিশ দেখুন" / "View notice" (file viewer panel, §13.22), DOCX → "নোটিশ ডাউনলোড" / "Download notice"
  (direct download; `rowActions().noticeAction`); "Edit" and "Cancel" **only for the organizer and the internal chair** (`myRole`
  ORGANIZER / CHAIR, or `organizedByMe` / `chairedByMe` on concurrent meetings cards), with the usual status rules
  (edit: scheduled and not ended; cancel: scheduled; Cancel opens the usual reason dialog). Admins keep their
  rights on the detail page.
- **Minutes item (v1.17 part 2, owner decision 2026-11-23; replaces the v1.11 "Upload minutes" rule and the v1.15
  `mode="officeReport"`):** ONE item, by the minutes status, the same in every menu (dashboard, meetings list, minutes page
  `/decisions`, my report, office report; `rowActions().minutes`):
  - **Pending** (no minutes file): "কার্যবিবরণী আপলোড" / "Upload minutes" (opens `/meetings/:id/decision`) for the meeting's
    people (organizer, internal chair, members; not admins or report viewers as such), only when an upload is allowed
    (started or completed, not cancelled);
  - **Complete** (at least one file, `decisionFileCount`): "কার্যবিবরণী দেখুন" / "View minutes" for everyone who sees the row —
    the file viewer panel with every file listed for switching (DOCX entries only offer Download); when every file is a
    DOCX (`decisionViewable` false on summaries, report and office report rows) "কার্যবিবরণী ডাউনলোড" / "Download minutes"
    (one file: saved directly; several: listed in the panel). **Never** "Upload minutes" then.
  - In the minutes panel header, users who may upload or delete minutes (`canUpload` or a file's `canDelete` from
    `GET /meetings/:id/decision`) see a small link "ফাইল যোগ / মুছুন" / "Add / remove files" to `/meetings/:id/decision`
    (also in the minutes panel of the meeting detail page).
- Office report rows: "বিস্তারিত দেখুন" (read-only), "সভার নোটিশ" (only with a file), the minutes item above, and "Edit" /
  "বাতিল করুন" ONLY when the viewer organizes or chairs that meeting.
- API support: `ConflictMeetingRefDto.chairedByMe`; office report rows carry the viewer's own `myRole`.
- Tests: `tests/unit/row-actions.test.ts`, `e2e/v110.spec.ts`, `e2e/no-icons.spec.ts` (the glyph only inside its button).

### 13.19 Meeting minutes UI "সভা কার্যবিবরণী" (v1.11, renamed v1.13)
- **Sidebar:** "সভা কার্যবিবরণী" / "Meeting minutes" between "কনকারেন্ট সভা" and "রিপোর্ট", with a small amber count of
  Pending decisions of the meetings I organize or chair (`GET /decisions/summary`; Bangla digits in Bangla; hidden
  when 0; screen readers hear "৩টি Pending কার্যবিবরণী").
- **`/decisions`** ("সভা কার্যবিবরণী"): tabs "Pending (n)" and "Complete (n)" with the meetings I organize or chair (meeting
  rows with the three-dot menu, paginated); below, the section "আমি সদস্য" / "As member": meetings where I am only a
  member and the decision is Pending (no counts for members), so members can upload. v1.19: meetings whose minutes
  are not required and that have no file appear in neither tab, nor in "আমি সদস্য", nor in the count (§6.9).
- **Dashboard:** no minutes card. (A decisions card with Pending / Complete counts shipped in v1.11 and was
  removed the same day, owner decision 2026-11-17; the `leads` field of `GET /decisions/summary`, used only by it,
  was removed too.)
- **`/meetings/:id/decision`:** meeting summary (title, date and time, venue, organizer as the wing), status badge
  (Pending amber / Complete green; a note instead when the meeting has not started or is cancelled), the upload form
  (only when allowed: a labelled native file input with `multiple`, no icons; client pre-check of type, size and
  count; one request per file with a progress bar and per-file errors from the backend), and the file list (name,
  uploader, time, size via `formatFileSize`; v1.17: ONE button per file — "দেখুন" / "View" (file viewer panel with all files
  listed, §13.22) for PDF / images, "ডাউনলোড" / "Download" for a DOCX —, then Delete with confirmation when allowed). Upload progress uses `apiUpload()` in `lib/api.ts` (XMLHttpRequest, same refresh and error rules).
- All texts in `messages/en.ts` / `bn.ts` (`decisions.*`, `rowMenu.upload`, `nav.decisions`). After an upload or
  delete every "decisions" query is refreshed with the meeting data (`lib/invalidate.ts`).
- Deployment (README §4.4 / §4.7 / §4.8; v1.23 file mirror §14): `DECISION_UPLOAD_DIR` on persistent storage, in the backups, writable only by
  the app user; `client_max_body_size` `6m` in nginx, 6 MB in IIS / Caddy (v1.22.1: one file of at most 5 MB per request).
- v1.13 wording guard: `backend/src/common/utils/wording.spec.ts` (the old name never in message files) and
  `frontend/tests/unit/messages.test.ts`.
- Tests: `tests/unit/row-actions.test.ts`, `tests/unit/format.test.ts`, `tests/unit/messages.test.ts`, `e2e/v111.spec.ts`, `e2e/no-icons.spec.ts` (`/decisions`).

### 13.20 Dashboard status filter (v1.15, owner decision 2026-11-20)
- Directly under the period tabs "আজ / এই সপ্তাহ / এই মাস / এই বছর" (v1.22; inside the tab panel, above the table) three
  buttons in this order: "সকল" / "All" (every meeting of the period, cancelled too), "চলমান" / "Pending"
  (status SCHEDULED), "সম্পন্ন" / "Complete" (status COMPLETED). No counts, no icons.
- "চলমান" is selected when the dashboard opens. The choice is kept when the period tab changes; the two work
  together (e.g. "এই সপ্তাহ" + "চলমান").
- A `role="group"` named "সভার অবস্থা" / "Meeting status"; each button has `aria-pressed`; the selected one is
  filled green (theme token), the others outlined.
- Week / month / year (v1.22): the filter goes to the server (`GET /meetings?status=SCHEDULED|COMPLETED`, query key
  `meetingsRange(from, to, status)`); today: `GET /meetings/today` has no status parameter, so the list is
  filtered in the browser. Logic in `lib/dashboard-filter.ts`.
- No match: the table's usual empty state of the tab ("আজ আপনার কোনো সভা নেই।" …).
- Texts: `dashboard.filterLabel`, `dashboard.filters.*` in `messages/en.ts` / `bn.ts`. "চলমান" / "Pending" is also the
  SCHEDULED status label everywhere (`meeting.status.SCHEDULED`, §13.12).
- **"এই বছর" / "This year" (v1.22, owner request 2026-11-29):** a fourth period tab after "এই মাস": 1 January 00:00 to
  the next 1 January 00:00 of the current Asia/Dhaka year (`yearRange()` in `lib/time.ts`). It works with the status
  filter like the other tabs (server-side `status`). Week, month and year are loaded page by page
  (`useInfiniteQuery`, `GET /meetings?from=&to=&status=&page=&limit=`; 100 rows per page for week / month, **50** for
  the year): while more pages exist, "আরও দেখুন" / "Show more" (`dashboard.loadMore`) under the list adds the next page,
  so a full year opens fast. Empty year: "এই বছরে আপনার কোনো সভা নেই।" / "You have no meetings this year.". No API change.
- **Today's summary (v1.22):** the "মোট ঘণ্টা" / "Total hours" card was removed from the dashboard (three cards: মোট সভা,
  আয়োজিত, অংশগ্রহণ). `summary.totalHours` of `GET /reports/me` stays: "আমার রিপোর্ট" and the office report keep their
  hours card and column.
- Tests: `tests/unit/dashboard-filter.test.ts`, `tests/unit/year-range.test.ts` (v1.22), `tests/unit/messages.test.ts`,
  `e2e/dashboard.spec.ts` (v1.22: the year tab, the filter with it, paging with "আরও দেখুন", no hours card).

### 13.21 Office report page "অফিস রিপোর্ট" (v1.15, owner decision 2026-11-20)
`app/(app)/office-report/page.tsx`, `components/reports/office-report-view.tsx` (samples: `docs/samples/office-report/`).
- **Menu:** admins keep "অফিস রিপোর্ট" in the admin section (link `/office-report`); non-admin OFFICE / WING officers get it
  as the LAST main menu item, below "প্রোফাইল" (`navFor(admin, t, officeReportScope)`); NONE officers see no item and the
  page shows "৪০৩" with "অফিস রিপোর্ট দেখার অনুমতি আপনার নেই।" (the API answers 403). `/admin/reports` redirects.
- **Top to bottom:** title "অফিস রিপোর্ট" with the range under it (no "পুরো অফিস" text; with an officer selected:
  "জনাব [name], [designation] · [wing] · [range]") and the button "PDF দেখুন" / "View PDF" (the shared label, §13.12; v1.17 file viewer panel); the filter bar (§13.7 period buttons, divider, date range picker, then "উইং" — OFFICE: "সকল উইং" + every wing;
  WING: their own wing plus (v1.16) the wings of their WING-scope additional charges — one wing: disabled; more: only
  those can be chosen — with the small lock — and "কর্মকর্তা", a searchable picker over `GET /users/directory`
  of the chosen wing or everyone, WING: own wing only); five cards; "উইংভিত্তিক তালিকা" (OFFICE, no wing / officer chosen;
  exactly 5 rows visible, the rest scroll inside the box under a sticky header; a wing name sets the wing filter; no
  helper text); "শীর্ষ ৫ অংশগ্রহণকারী" (name, designation on a small second line, + wing for OFFICE; সভা, ঘণ্টা; note
  "আয়োজক, সভাপতি ও সদস্য — সব ভূমিকার সভা গোনা হয়েছে।") next to "সবচেয়ে ব্যস্ত ৫ দিন" (তারিখ, সভা, ঘণ্টা); "সভার তালিকা"
  with the selects অবস্থা, আয়োজক উইং (OFFICE), সভাপতি, ভূমিকা (with an officer) and the columns তারিখ (dd/mm/yyyy), সময়
  (24-hour HH:mm, `formatNumericDate` / `formatClock`), বিষয়, আয়োজক উইং, সভাপতি (the chair's designation, as in the
  samples), স্থান, [ভূমিকা badge], অবস্থা, ⋮ (§13.18 office mode). No charts; the old "পদবি অনুযায়ী" and "শীর্ষ ১০ আয়োজক"
  are gone. All filters live in the address; "PDF দেখুন" sends the same filters and page.
- Texts: `officeReport.*`, `nav.officeReport`, `rowMenu.viewMinutes` / `downloadMinutes`, `admin.officeReportScope*` in en / bn.

### 13.22 File viewer side panel (v1.17, owner decision 2026-11-23)
ONE shared component, `components/files/file-viewer-panel.tsx` (`FileViewerPanel`, `FileViewButton`); rules in
`lib/file-viewer.ts` (unit-tested). Used by the report PDFs (আমার রিপোর্ট, অফিস রিপোর্ট: "PDF দেখুন"), the row menu
(notice, minutes), the meeting detail page (notice row; v1.17 part 2: the other attachments and the minutes files) and
the minutes page file list.
- **Meeting detail page (v1.17 part 2):** under the notice, "অন্যান্য সংযুক্তি" lists the attachments by name (file name
  below) and then "সভা কার্যবিবরণী" lists the minutes files, each with "দেখুন" / "View" (the panel) or, for a DOCX,
  "ডাউনলোড" / "Download". Each list comes from its own endpoint (`GET /meetings/:id/attachments`,
  `GET /meetings/:id/decision`) and is shown only when allowed (403 → hidden) and not empty. Not in the "⋮" menu.
- **Layout:** a native modal `<dialog>` (`role=dialog`, named by the file name) that slides in from the right: half the
  width from 768 px up, full screen below. The page behind stays mounted and keeps its state (filters, scroll, forms).
  The slide (200 ms, `@starting-style`, off with reduced motion) is the one exception to "no animation" (§13.16).
- **Header:** the file name (the server's `Content-Disposition` name once loaded), "ডাউনলোড" / "Download" and
  "বন্ধ করুন" / "Close" (v1.25; "Close" in both languages before). With several files (minutes) the header lists them: "দেখুন" / "View" switches, DOCX entries only
  offer "ডাউনলোড" / "Download".
- **Inside the Android app (v1.25, owner decision 2026-12-05):** when the user agent contains `BBSMeetingApp`, a single
  PDF / JPG / PNG ("PDF দেখুন", "নোটিশ দেখুন", "কার্যবিবরণী দেখুন", attachment "দেখুন") is fetched as usual and handed
  to the app's own viewer through the JS bridge (`lib/in-app-viewer.ts` `openInAppViewer`, handler `bbsSaveFile`,
  `action: "view"`, `fallback: true`: a refusal shows no app error message); the panel is not shown (only a small loading status). With several files the panel opens as a
  list and each "দেখুন" opens the app's viewer. If the bridge is missing or refuses, the panel is shown as before.
  Normal browsers never take this path.
- **Closing:** Escape, a click on the dim background or "বন্ধ করুন" / "Close"; focus is trapped inside while open (native modal) and
  returns to the opener (the row menu's "⋮" button for the row menu).
- **Showing:** the file is fetched with the session (`apiDownload`) and shown through a Blob URL — PDF in an `iframe`,
  JPG / PNG in an `img` fit to the width. Only these types become a viewable Blob (`viewKind`); the URL is revoked when
  the file changes or the panel closes. CSP: `blob:` in `frame-src` and `img-src` only (§13.8).
- **No inline PDF:** iPhone / iPad (incl. iPadOS reporting a Mac) and browsers with `navigator.pdfViewerEnabled === false`
  show "এই ফোনে এখানে দেখা যাচ্ছে না।" / "This file can't be shown here on this device." with "নতুন ট্যাবে খুলুন" /
  "Open in new tab" and "ডাউনলোড" / "Download".
- **DOCX** (only files stored before v1.22; new DOCX uploads are refused, §6.8) is never shown in the panel: it is a direct download labelled "ডাউনলোড" / "Download" ("নোটিশ ডাউনলোড" in the
  row menu).
- **Backend:** PDF / images `inline`, DOCX always `attachment`, safe file names, `nosniff`, every permission and scope
  check unchanged (§6.8, §6.9, §6.6); `noticeMime` on list rows decides the row menu label.
- Tests: frontend `tests/unit/file-viewer.test.ts`, `row-actions.test.ts`, `messages.test.ts`, `pdf-label.test.ts`,
  `e2e/v117.spec.ts` and the updated `reports`, `office-report`, `digits`, `v111`, `v113` specs; backend
  `decision-file.spec.ts`, `notice-mime.spec.ts`, `test/notices.e2e-spec.ts`, `test/decisions.e2e-spec.ts`,
  `test/reports-admin.e2e-spec.ts`, `test/office-report.e2e-spec.ts`.

### 13.23 Notice-fill review buttons (v1.24 part 2, owner request 2026-12-02)
Sample: `docs/samples/v1.24/notice-buttons-sample.png`. Applies to the review under "নোটিশ থেকে পূরণ করুন" (§6.12, §13.6).
- **Button variants** (`components/ui/button.tsx`, theme tokens only, light theme — the app has no dark mode):
  - `officer` (add an officer): green outline, green text; hover / keyboard focus: filled dark green (`brand-800`), white
    text, 1 px lift and `shadow-md`; pressed: `brand-900`, no lift. The wide form is `CandidateButton`
    (`components/ui/candidate-button.tsx`): the name in bold on line 1, "designation · wing" muted on line 2,
    "+ যোগ করুন" on the right (accessible name stays "<name> — যোগ করুন" / "<name> — সভাপতি করুন").
  - `guest` ("অতিথি হিসেবে যোগ করুন"): blue outline (`--color-info` `#1d4ed8`), bold; hover `info-tint`, pressed
    `info-tint-strong`.
  - `dismiss` ("বাদ দিন"): grey, low emphasis; hover light red background with red text; pressed `red-100`.
  - All: pointer cursor, pressed state, the global `:focus-visible` ring, 150 ms transitions (none with reduced motion),
    WCAG AA pairs in `tests/unit/contrast.test.ts`.
  - Used for the same kind of button elsewhere without changing behaviour or labels: participant picker "যোগ করুন"
    and "এই তালিকার সবাইকে যোগ করুন" (`officer`), guest "যোগ করুন" (`guest`), the "বাদ দিন" of participant and guest
    chips (`dismissChipClass`), the chair candidates of the review (`CandidateButton`).
- **Review layout** (`components/meetings/notice-fill.tsx`, `notice-review.tsx`): one instruction line on top
  ("নোটিশে পাওয়া নামগুলো যাচাই করুন: সঠিক কর্মকর্তাকে **যোগ করুন**, তালিকায় না থাকলে **অতিথি হিসেবে যোগ করুন**,
  অপ্রয়োজনীয় হলে **বাদ দিন**।"); sections "নিশ্চিত মিল" (green chip), "সম্ভাব্য মিল" (amber chip), "মেলেনি" (grey chip),
  counts in the UI language's digits. Each open card: "নোটিশে লেখা:" / "In the notice:" (+ the group note as a small
  badge) and the notice text in a light box, clamped to 2 lines with "আরও দেখুন ▾ / কম দেখুন ▴" when longer
  (`components/ui/clamped-text.tsx`).
- **Card states** (`lib/notice-review.ts`, pure): open → "✓ যোগ হয়েছে — <name>, <designation>" (green) / "✓ অতিথি
  হিসেবে যোগ হয়েছে" / dismissed (collapsed: "বাদ দেওয়া হয়েছে · ফেরত আনুন", the undo reopens the card). Cards are never
  removed, so the counts stay. Sure lines start as added; one that did not fit the participant limit starts open with
  its officer as the only candidate. The chair box keeps its v1.21 / v1.22 behaviour with the new variants.
- Tests: `tests/unit/notice-review.test.ts`, `tests/unit/notice-fill.test.ts` (sure lines), `e2e/v124-notice-buttons.spec.ts`
  (chips, hover / focus styles, add / guest / dismiss / undo, clamp), `e2e/v121-notice-fill.spec.ts` (updated),
  `e2e/no-icons.spec.ts` (the glyphs allowed only there).

## 14. Deployment (v1.22.1, v1.23)

The server may be **Ubuntu** or **Windows Server 2016 / 2019 / 2022** (first deployment: Server 2016); both are supported with the same
code. Everything is in [DEPLOY.md](DEPLOY.md): shared rules (backend order `npm ci` → `npm run build` →
`npm run migration:run:prod` → `npm run seed` → `npm prune --omit=dev`; new secrets on the server; only ports 80 / 443
open; `officers.csv` copied securely and deleted after the import; smoke check with `/api/v1/health`), **Part A:
Ubuntu** (systemd, nginx + certbot, ufw, cron backups; files in `deploy/linux/`) and **Part B: Windows Server**
(NSSM services under a non-admin account, IIS or Caddy, Windows Firewall, Task Scheduler backups; files in
`deploy/windows/`). Restore: `deploy/restore.md`. Production npm scripts must stay Windows-safe
(`node deploy/check-npm-scripts.mjs`). Upload limit at the proxy: 6 MB; notice-extract timeout 180 s.

**v1.23 (2026-12-01)** — backups, lockfiles and the lessons of the first real deployment (Windows Server 2016):
- **Backups** (`deploy/windows/backup.ps1`, `deploy/linux/bbs-meeting-backup.sh` + cron 02:30, after the storage cleanup
  of §6.14 at 02:00): daily `pg_dump -Fc`, kept `KeepDays` (14). Files: no daily full archive any more but ONE mirror
  `<BackupDir>/files/{uploads,decisions}` that copies only new or changed files (robocopy `/E /XX` / rsync without
  `--delete`). Files gone from the source are first moved to `files/_deleted/<YYYY-MM-DD>/…` (the day they
  disappeared); date folders older than `KeepDeletedDays` (30) are purged — the folder name is the only state. A missing
  source folder stops the run before anything is moved. `backup.log`: one line per run (copied, moved to _deleted,
  kept-deleted, purged, dump size); exit code 1 on any error. The scheduled task uses the full path
  `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`. Restore (`deploy/restore.md`) = `pg_restore` + copy the
  mirror back (+ the `_deleted/<date>` folders after the dump's date for an older dump).
- **Lockfiles:** every `packages` entry of `backend/` and `frontend/package-lock.json` has a `version`
  (npm ci 11.19+ fails with "Invalid Version" otherwise); checked by `scripts/check-lockfile.mjs`, which runs first in
  `npm run lint` of both packages. Fix: delete the bad entry, `npx npm@11.19.1 install --package-lock-only
  --ignore-scripts`, review that no version changed.
- **Windows (DEPLOY.md Part B):** Server 2016 supported; machine PATH must contain `System32\WindowsPowerShell\v1.0` and
  `System32\Wbem`; PowerShell 5.1 needs `[Net.ServicePointManager]::SecurityProtocol = 'Tls12'`; npm 11.19+ runs no
  install scripts → `npx puppeteer browsers install chrome` after every backend `npm ci` (argon2 uses its prebuilt
  binary); `UPLOAD_DIR` and `DECISION_UPLOAD_DIR` are sibling folders; test phase without a domain on IIS `<IP>:8443`
  with a self-signed IP certificate; SMTP with Gmail (465, `SMTP_SECURE=true`, App Password, ~500 mails / day, quoted
  `MAIL_FROM`); "Update to a new version" = stop services → fetch → checkout tag → npm ci → build →
  `migration:run:prod` → prune → start → health check. `install-services.ps1` sets the password of an existing service
  account, gives the web service `BACKEND_URL=http://127.0.0.1:4000` and makes `.next/standalone/.next/cache` writable
  for the service account.

## 15. Android app (`mobile/`, v1.25)

A Flutter (3.50, Android only, minSdk 24) **WebView shell** around the live website: the website stays the single source of
truth and website features are never re-built in Flutter. Details and commands: `mobile/README.md`.
- Config by `--dart-define`: `BASE_URL`, `ALLOWED_HOSTS`, `PINNED_CERT_SHA256` (`mobile/lib/config.dart`).
- Only `https` on `ALLOWED_HOSTS` opens in the app; every other link (mailto:, tel:, whatsapp:, other hosts) opens outside.
- Certificate pinning: a certificate Android does not trust is accepted only when the host is allowed AND the SHA-256 of
  the leaf certificate matches a pin (`isTrustedCert`, `lib/security/cert_pin.dart`); the WebView and every Dart request
  (one shared `HttpClient`) use the same check. Certificates Android trusts work as usual. Never "accept all".
- Downloads: the website's `saveBlob()` (blob: link) and the file viewer's `window.open(blob:)` are caught by an injected
  script and saved to the public Downloads folder (MediaStore on Android 10+); plain https downloads use the WebView's
  cookies and the pinned client. JS handlers live in `lib/bridge/` and run only for pages on an allowed host.
- Update check: `GET {BASE_URL}/api/v1/app/android-version` on start and on resume (at most every 6 h); failures are ignored.
  The APK URL must be https on an allowed host.
- Server side (part 2, `backend/src/modules/app-release/`): both routes public with the normal per-IP rate limit. The
  version comes from `ANDROID_APP_VERSION_CODE` / `_VERSION_NAME` / `_MIN_VERSION_CODE` / `_NOTES`; `apkUrl` is the
  RELATIVE path `/api/v1/app/android.apk` (v1.25 fix, hairpin-safe: the app resolves it against the BASE_URL it uses and
  downloads only when the resolved host is in ALLOWED_HOSTS; absolute URLs are still accepted); `apkSize` in bytes. 404 "অ্যাপ এখনো প্রকাশ হয়নি" (`APP_NOT_PUBLISHED`) when the version code
  is unset or `bbs-meeting.apk` is missing (also an empty file, a folder or a symbolic link). The APK is always the fixed
  file `APP_DOWNLOADS_DIR/bbs-meeting.apk` — no part of the request becomes a path. Headers: `application/vnd.android.package-archive`,
  `attachment; filename="bbs-meeting.apk"`, Content-Length, nosniff.
- Frontend: public page `/app` "মোবাইল অ্যাপ" (name, version, size, "অ্যাপ ডাউনলোড করুন" as a same-origin link, install
  steps incl. "Install unknown apps"; 404 → "অ্যাপ এখনো প্রকাশ হয়নি"). The "মোবাইল অ্যাপ" link on the login page and in the user
  menu appears only when the user agent says Android and does not contain `BBSMeetingApp` (`lib/mobile-app.ts`).
- **Push (v1.26, parts A + B):** code in `mobile/lib/push/` (+ `lib/bridge/push_token_handler.dart`). Contract:
  - bridge handler `getPushToken` → `{ ok: true, token }` or `{ ok: false }`; the website calls it only on logout
    (`frontend/lib/push-bridge.ts`, 2 s timeout) and then `DELETE /api/v1/devices { token }`;
  - the app registers its FCM registration token itself: after a logged-in page (WebView `onLoadStop` and in-page
    navigations, debounced 2 s; never on public pages) and on token refresh: `POST /api/v1/devices { token, platform:
    "android", appVersion }` with the pinned `HttpClient`, the WebView's cookies and `Origin: <BASE_URL origin>` (the
    backend's CSRF rule). 401 / errors are ignored silently. Again at most once a day unless the token changes; the
    login page and the logout (`getPushToken`) forget the registration so the next user registers at once;
  - permission (Android 13+): only after login (checked with `GET /api/v1/auth/me`), once: the dialog "সভার আমন্ত্রণ ও
    পরিবর্তনের খবর ফোনে পেতে বিজ্ঞপ্তির অনুমতি দিন" → "অনুমতি দিন" (system prompt) / "পরে". Any answer is remembered;
    no reminder, no second question; without permission the app does not register;
  - channel id `meetings` "সভার বিজ্ঞপ্তি" (high importance), white icon `ic_stat_bbs` (the logo's pie,
    `mobile/tool/make_notification_icon.py`); while the app is open the push is shown by flutter_local_notifications;
  - a tap (app closed, in the background or open) opens `data.url`: a path → BASE_URL + path; an absolute URL only if
    https on ALLOWED_HOSTS; anything else is ignored (`notificationTarget`, `lib/push/push_rules.dart`);
  - the user menu shows "পরীক্ষামূলক বিজ্ঞপ্তি পাঠান" only inside the app (`BBSMeetingApp` in the user agent).
- **Notice scan (v1.27 part B, app 1.2.0+3):** `lib/scan/` + `lib/bridge/scan_notice_handler.dart`. Contract:
  - bridge handler `scanNotice` (website: `frontend/lib/scan-bridge.ts`, button only when the user agent says
    `BBSMeetingApp/1.2.0` or later) → `{ ok: true, fileName, mimeType, base64 }`, `{ ok: false, cancelled: true }` or
    `{ ok: false, error: "unavailable" | "too_large" | "busy" | "failed" }` (the website shows one message:
    "স্ক্যান করা যায়নি। আবার চেষ্টা করুন অথবা ফাইল বেছে নিন।");
  - scanner: `google_mlkit_document_scanner` 0.7.2 (Google Play services
    `play-services-mlkit-document-scanner` 16.0.0), mode full (edge detection, crop, deskew, clean-up filters), JPEG
    pages, at most 10, no gallery import. Its camera screen runs inside Google Play services: **no CAMERA permission**
    in the app. Needs Google Play services (the module is downloaded on first use); otherwise `unavailable`;
  - size: every page is re-encoded natively (`MainActivity` channel `bd.gov.bbs.bbs_meeting/scan`, `encodeJpeg`, only
    files in the app's own storage) at the first level that fits 5 000 000 bytes: long side 3508 px q85 (≈ 300 DPI
    A4) → 3000 q80 → 2480 q75 → 2339 q65 (≈ 200 DPI); none fits → `too_large`. One page → `notice-scan-<date>-<time>.jpg`;
    several → `.pdf` built in Dart (`buildJpegPdf`: one JPEG per page, DCTDecode, A4 wide), which the OCR reads through
    the page images (§6.12; the first 3 pages are read). The scanner client copies its pages into
    `cacheDir/mlkit_docscan_ui_client/` (checked in the library), which `encodeJpeg` accepts. The scanner's files are deleted afterwards;
  - tests: `mobile/test/scan_rules_test.dart`, `frontend/tests/unit/scan-bridge.test.ts`, `image-shrink.test.ts`,
    `frontend/e2e/v127-notice-scan.spec.ts` (bridge mocked), backend `text/pdf-pages-scan.spec.ts`,
    `extractors/ocr-extractor.spec.ts`.
- **Offline meeting view (v1.27 part C, app 1.2.0+3):** `lib/offline/`, `lib/screens/offline_meetings_screen.dart`.
  - **Fetch:** `GET /api/v1/me/offline-meetings` (§8) with the pinned client and the WebView's cookies
    (`lib/security/web_session.dart`, shared with push): after a logged-in page (debounced 2 s, at most every 15 min;
    right after login at once) and on app resume (at most every minute, only after a logged-in page). 401 / errors keep
    the stored copy.
  - **Stored:** ONE app-private file `offline_meetings.json` in the app support folder (Android `files/`; no shared
    storage, no backup: `allowBackup=false` + `data_extraction_rules.xml`): `{ version, userId, syncedAt, meetings }` with
    only the compact fields above. No notices, attachments or minutes offline.
  - **Deleted:** on the login page, on the website's logout (the `getPushToken` bridge call is the logout signal) and
    when the server's `userId` differs from the stored one (old copy deleted before the new one is written).
  - **Screens** (native Bangla, text only): the offline screen "ইন্টারনেট সংযোগ নেই" gets "সংরক্ষিত সভা দেখুন" when a
    copy exists → list grouped by day ("আজ", "আগামীকাল", then "<weekday>, <date>"; today and later first, then "আগের
    সভা" newest first), cards with title, time, venue and a status chip (চলমান / বাতিল / সম্পন্ন, the website's words);
    detail with title, date and time, venue, chair, organizer, members, agenda; banner "অফলাইন — শেষ হালনাগাদ: <date
    time>". Bangla digits, months, weekdays and "পূর্বাহ্ণ" / "অপরাহ্ণ" like `frontend/lib/format.ts` (Dhaka clock).
    Pull-to-refresh and "আবার চেষ্টা করুন" go back to the website when online; the screens also close by themselves when
    the connection comes back.
  - Tests: `mobile/test/offline_test.dart` (parsing, formatting, 15-minute rule, deleting on login page / logout / user
    switch), backend `offline-meetings.rules.spec.ts`, `test/offline-meetings.e2e-spec.ts`.
- Publishing an APK: DEPLOY.md B14 (`deploy/windows/publish-apk.ps1`); versionCode must always increase.
- Permissions: INTERNET, ACCESS_NETWORK_STATE, REQUEST_INSTALL_PACKAGES, POST_NOTIFICATIONS (v1.26; Android 13+ asks),
  storage only on Android 7–9 (maxSdkVersion 28).
  No location, no CAMERA (the file chooser uses the camera app; v1.27: the notice scanner runs in Google Play services). No backup of app data (login cookies).
- Release signing from `mobile/android/key.properties` (git-ignored, like `*.jks` / `*.keystore`); without it the
  release build is signed with the debug key and warns.
- The app's own screens are text-only (no icons). The BBS logo is used for the launcher icon and the splash screen
  (v1.25 request).
