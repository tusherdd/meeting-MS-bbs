# Security — SPEC.md §9, item by item

How each security requirement of SPEC.md §9 is implemented and how it is verified.
Paths are relative to `backend/`. Unit tests: `npm run test`. End-to-end tests: `npm run test:e2e`
(run against the separate test database `DB_NAME_TEST`, never the development database).

| # | Requirement | Where implemented | How tested |
|---|---|---|---|
| 1 | Passwords: argon2id; ≥ 8 chars with letters + digits; not equal to the email; never returned; **never mailed** | `src/common/utils/password.ts` (`checkPasswordStrength`, `hashPassword`); DTO mappers with explicit field lists (`users/user-mapper.ts`, `auth.service.ts#getMe`); new accounts / admin resets get the default officer password from `DEFAULT_OFFICER_PASSWORD` (owner decision 2026-11-09, `users/default-password.ts`); their mails only say "অফিস থেকে জানানো Default Password" | `password.spec.ts`; `auth.service.spec.ts`; `mail-templates.spec.ts`; e2e checks that no response contains `passwordHash` and no mail contains the default password (`users.e2e-spec.ts`, `default-password.e2e-spec.ts`) |
| 2 | Login: generic error; **no account lock** (owner decision) but a progressive delay 2 s → 30 s after 5 failures, same for unknown emails; `lastLoginAt` recorded | `auth/auth.service.ts#login`, `auth/login-attempt.service.ts` | `login-attempt.service.spec.ts` (delay table, unknown-email tracker); `auth.e2e-spec.ts` (identical body, measured delays, counter reset) |
| 3 | Access 15 min, refresh 7 days, rotation, reuse detection (revoke all), refresh stored hashed | `auth/token.service.ts` (row lock on rotation, `replacedById`) | `auth.e2e-spec.ts` (reuse revokes every session, only SHA-256 hashes stored) |
| 4 | Cookies: httpOnly, secure in production, sameSite lax/strict, refresh path `/api/v1/auth`; Bearer accepted | `auth/auth-cookies.service.ts`, `common/guards/jwt-auth.guard.ts` | `auth.e2e-spec.ts` (Set-Cookie flags); production startup check requires https URLs (`env.validation.ts#productionProblems`) |
| 5 | CSRF: Origin check for cookie-authenticated unsafe requests | `common/guards/origin.guard.ts` | `auth.e2e-spec.ts` (missing / foreign Origin → 403, Bearer not affected) |
| 6 | Global ValidationPipe (whitelist, forbidNonWhitelisted, transform); a DTO for every input | `common/pipes/validation.pipe.ts` (Bangla messages), DTOs in every module | `validation.pipe.spec.ts`; forbidden-field e2e (`profile.e2e-spec.ts`, `auth.e2e-spec.ts`) |
| 7 | helmet, strict CORS allowlist, global throttling: per user id when logged in (`THROTTLE_USER_LIMIT`, 300/min), per IP otherwise (`THROTTLE_LIMIT`, 100/min); login and password routes stricter and always per IP; mail and PDF routes stricter | `src/app.setup.ts` (explicit CSP, HSTS in production, CORS), `app.module.ts` (ThrottlerGuard with `common/throttling/throttle-identity.ts`: signature-checked token → `user:<id>`, else `ip:<addr>`; `@ThrottleByIp()`), `auth.constants.ts`, `profile.constants.ts`, `reports.controller.ts`; `TRUST_PROXY` for the real client IP behind nginx | `throttle-identity.spec.ts` (user vs IP, forged/expired/refresh tokens → IP, `@ThrottleByIp` routes), `env.validation.spec.ts`; `health.e2e-spec.ts`, `reports-admin.e2e-spec.ts` (CSP, no HSTS outside production); manual check: `X-RateLimit-Limit` 100 without and 300 with a session, 429 after 10 logins |
| 8 | Env validated at startup; refuses weak/missing secrets; production safety checks | `src/config/env.validation.ts` (Joi + `productionProblems`: Swagger auth, explicit `MAIL_DRY_RUN`, no localhost CORS, https URLs; `DEFAULT_OFFICER_PASSWORD` required and must meet the password rule — allowed in production since 2026-11-09, one warning log line without the value) | `env.validation.spec.ts` |
| 9 | Uploads: size limit, magic-byte check, random names, outside `src/`, served read-only | `profile/avatar-image.ts` (magic bytes + sharp re-encode to 512×512 WebP, EXIF/GPS removed), `avatar-storage.service.ts`, `common/utils/uploads.ts`, `app.setup.ts#serveUploads` (nosniff, Cache-Control, no listing) | `avatar-image.spec.ts`, `uploads.spec.ts`, `profile.e2e-spec.ts` (fake image 400, too large 413, EXIF gone, no directory listing); minutes + notice files + other attachments (v1.11 / v1.13 / v1.17): `decisions/decision-file.ts` (v1.22: only PDF / JPEG / PNG by the bytes, max 5 MB; every ZIP / DOCX / DOCM and legacy .doc refused; `docx.ts` removed), private `decision-storage.service.ts` (`notices/`, `attachments/` subfolders; max 5 attachments, organizer only), download with nosniff + no-store, old DOCX files (before v1.22) always attachment — tests `decision-file.spec.ts`, `notices.service.spec.ts`, `attachments.service.spec.ts`, `decisions.e2e-spec.ts`, `notices.e2e-spec.ts`, `attachments.e2e-spec.ts`; notice extraction (v1.21, SPEC §6.12): same checks (`processDecisionFile`), memory storage only, never stored, 20 per user per day, OCR / PDF with npm packages only (no shell tools), pdfjs and tesseract read only local data files (fonts, CMaps, WASM, traineddata), no network |
| 10 | Authorization in services (organizer/admin for meetings, SUPER_ADMIN protected) | `users/user-policy.ts`, `meetings/meetings.service.ts#assertCanManage`, `change-requests.service.ts` (no self-approval), `RolesGuard` | `user-policy.spec.ts`; `users.e2e-spec.ts`, `meetings.e2e-spec.ts` (403/404 matrix) |
| 11 | Only parameterised queries | TypeORM repositories / query builder with bound parameters; the few raw SQL statements (`conflict-engine.service.ts`, `meeting-scheduler.service.ts`, health) use `$1…` placeholders; LIKE input escaped (`common/utils/sql.ts`) | Code review (no `${…}` user values inside SQL); `sql.spec.ts` |
| 12 | Link tokens: 32 random bytes, stored hashed, single use, expiring | `common/utils/token.ts`; reset / set-password (`password-tokens.ts`), notification-email verify (`profile.service.ts`) | `token.spec.ts`; e2e: single use, expiry, older links closed (`auth`, `profile`, `users` e2e) |
| 13 | Audit log for login, user changes, change-request decisions, meeting changes, priority changes (+ more) | `audit/audit.service.ts`, called inside the same transactions; read API `GET /audit-logs` with redaction (`audit/redact.ts`) | Audit assertions in every e2e suite; `redact.spec.ts`; `reports-admin.e2e-spec.ts` (secrets / phones redacted); v1.21 `NOTICE_EXTRACTED` holds only method / success / duration (+ AI fallback, cache flag, latency, token counts, error class) — never notice text, names or the API key; v1.21 `SETTING_CHANGED` (key, old / new value) |
| 14 | Swagger only when `SWAGGER_ENABLED=true`; in production only with basic auth | `src/app.setup.ts` (`basicAuth`), `productionProblems` | Manual check in step 1 (404 when disabled); `env.validation.spec.ts` |
| 15 | Errors never leak stacks or SQL in production | `common/filters/all-exceptions.filter.ts` (uniform body; `requestId` only for a SUPER_ADMIN, v1.24), `common/logging/safe-typeorm-logger.ts` (never logs query parameters) | `all-exceptions.filter.spec.ts`, `safe-typeorm-logger.spec.ts` |
| 16 | Personal seed files git-ignored | `.gitignore` (`backend/src/database/seeds/data/`, `officers*.csv`, `.env*`, `backend/tmp/`) | `git check-ignore` (step 3); seed output prints only `source_sl` numbers |

## Additional measures

- **Request ids (v1.24):** every request gets an id, and the access log always writes it (method, path without the query string, status, duration, id). Only a logged-in SUPER_ADMIN gets it back (`X-Request-Id` header, and `requestId` in error bodies); admins, officers and requests without a session (login, forgot password) never receive it (`common/middleware/request-id.middleware.ts` `visibleRequestId()`, `common/interceptors/request-id-header.interceptor.ts`, the exception filter). No request body is ever logged.
- **Mail privacy:**
  - mail bodies are deleted once sent, SENT rows are removed after 30 days, and `lastError` never contains SMTP credentials;
  - dry-run logs show only the masked recipient and the subject.
- **Meeting privacy:** someone who is not one of a meeting's people (and not an admin) gets 404 for it, and never sees the titles of other people's meetings.
- **PDF rendering:**
  - JavaScript is disabled and every network request is blocked;
  - the font is embedded, and all values are HTML-escaped (`report-template.spec.ts`);
  - at most 2 renders run at once, with a 30 s timeout.
- **Race safety:** advisory locks per officer in the conflict engine, and row locks on token rotation, change-request decisions and reset tokens. Tested with parallel requests (`meetings.e2e-spec.ts`).

- **Push notifications (v1.26, SPEC.md §6.5):**
  - The Firebase service-account key is a file outside the repo (`FIREBASE_SERVICE_ACCOUNT_FILE`, absolute path; Windows
    `F:\bbs\secrets\firebase-admin.json`, SYSTEM + Administrators full control, the service account read only —
    `deploy/windows/enable-push.ps1`). `.gitignore` blocks `firebase-admin*.json` and `google-services.json` everywhere.
    Its content is never logged: a bad file gives one WARN naming only the problem (path not absolute, `ENOENT` /
    `EACCES`, not JSON, not a service account, refused by Firebase).
  - Device tokens are stored per user; `/devices` needs a login and the CSRF Origin check like every other route; a user
    can delete only their own token; at most 10 phones per user. Logs never contain tokens.
  - A push carries only what the bell shows (title, short text, meeting id, a website path) — never e-mails, files or
    passwords. Guests get none. Pushes leave only after the database transaction committed. Tests map
    `firebase-admin` to a mock, so no test can reach Firebase.
- **AI notice reading (v1.21 part 2, SPEC.md §6.12–6.13):**
  - Off by default (setting `noticeExtractionMethod = OCR`: everything stays on our server). **When an admin turns AI on, the content of every notice read with "fill the form from the notice" is sent to Anthropic** (the PDF or the downscaled image; v1.22: no DOCX). The admin must have the **office's approval** before switching it on.
  - Only the notice is sent — never the officer list, names from our database, e-mails or the user. Officer matching always runs on our server.
  - `ANTHROPIC_API_KEY` lives **only in `backend/.env`** (never in git, the database, logs, audit rows, API responses or the UI). The API only says whether a key is set (`aiAvailable`). Without a key the AI option cannot be chosen (400) and the local OCR is used.
  - Logs and audit hold only method, success, latency, token counts and the error class — never the content, the reply or the key. The SDK runs with logging off and no retries.
  - Results are cached **in memory only** for 1 hour by the file's sha256 (at most 100 entries, gone on restart) so the same file is never sent twice. 20 extractions per user per day stay in force.
  - On any AI problem (no key, timeout `NOTICE_AI_TIMEOUT_MS`, network, rate or spend limit, refusal, invalid JSON) the local OCR is used automatically; the reply is validated with zod and never trusted as instructions.

- **Android app download (v1.25 part 2, SPEC.md §15):**
  - `GET /api/v1/app/android-version` and `GET /api/v1/app/android.apk` are public (no login) with the normal per-IP rate limit; they reveal only the published version and the APK.
  - The APK is always the fixed file `APP_DOWNLOADS_DIR/bbs-meeting.apk`: no part of the URL or query becomes a path. An empty file, a folder or a symbolic link with that name is never served (`lstat` + `O_NOFOLLOW` where available). Tests: `app-release.service.spec.ts`, `test/app-release.e2e-spec.ts` (encoded `../` paths, query parameters).
  - The service account only needs read permission on the folder (`deploy/windows/publish-apk.ps1`). Integrity: Android installs an update only when it is signed with the same key; the app downloads it over the pinned connection.

## Known open items

- **Shared default password (owner decision 2026-11-09):** all officer accounts start with, and after an admin reset return to, one
  known password, with no forced change. Anyone who knows it can sign in as any officer who has not changed it. Admins can list
  those accounts with `GET /users?passwordIsDefault=true`.

- `npm audit`: no high or critical issue remains in production dependencies.
  - **Production:** `typeorm` 0.3 has moderate advisories through its CLI dependencies `glob`/`minimatch`. The fix is TypeORM 1.x, a breaking upgrade, so this is planned separately.
  - **Development tools only** (Jest, typescript-eslint, Nest CLI): moderate advisories, not part of the running app.
- The in-memory failed-login tracker for unknown emails is per process. With several app instances it should move to a shared store such as Redis.
- After a password change or reset, an already-issued access token stays valid for at most 15 minutes. Refresh tokens are revoked immediately. Deactivation and role changes take effect on the very next request, because the guard reads them from the database each time.
