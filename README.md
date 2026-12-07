# BBS Meeting Schedule System

An office-wide web application for the Bangladesh Bureau of Statistics (BBS) and the Statistics &
Informatics Division (SID). Every officer creates and manages meetings. Each meeting carries a
**priority taken from the chair's designation** (the organizer's with a guest chair or no chair): a
higher-priority meeting is never blocked by a clash; the organizers and shared officers of the lower-priority
meetings are informed and may cancel or decide otherwise. Guest officers (অতিথি কর্মকর্তা) without an account
can be invited by email (v1.5).
Officers have a dashboard and day / week / month / year reports (with Bangla PDF);
admins manage users, designations, wings, change requests, office reports, the mail queue and the
audit log. The UI is in Bangla.

| Document | Contents |
|---|---|
| [`SPEC.md`](SPEC.md) | Rules, data model, API list, security requirements (source of truth) |
| [`docs/API.md`](docs/API.md) | Every endpoint (generated from `docs/openapi.json`) |
| [`docs/ERD.md`](docs/ERD.md) | Database diagram |
| [`docs/SECURITY.md`](docs/SECURITY.md) | SPEC §9 item by item: where implemented, how tested |
| [`backend/README.md`](backend/README.md) | Backend details (scripts, tests, seeds) |
| [`frontend/README.md`](frontend/README.md) | Frontend details (proxy, Playwright) |

---

## 1. Architecture

```mermaid
flowchart LR
    B[Browser] -- HTTPS --> N[nginx<br/>TLS, one domain]
    N -- "/ (pages)" --> F[Next.js frontend<br/>standalone server :3000]
    N -- "/api/v1/*, /uploads/*" --> A[NestJS API :4000]
    F -. "server-side rewrite<br/>(development)" .-> A
    A --> P[(PostgreSQL 16+)]
    A --> U[/uploads folder<br/>profile photos/]
    A -- "outbox worker<br/>every minute" --> S[Office SMTP]
    A --> C[Headless Chrome<br/>Bangla PDF reports]
```

- **Frontend** (`frontend/`): Next.js 16, React 19, Tailwind. Talks only to `/api/v1` on the same origin;
  the session lives in httpOnly cookies set by the backend (no token in JavaScript).
- **Backend** (`backend/`): NestJS 11, TypeORM migrations, JWT access + refresh tokens, argon2id,
  conflict engine with advisory locks, mail outbox, cron jobs, Puppeteer PDFs.
- **Database**: PostgreSQL. Times are stored in UTC; days, weeks, months and years are computed in Asia/Dhaka.
- **Fonts**: Bangla in NikoshBAN (Bangladesh government standard), English in Times New Roman. See SPEC.md §13.10.
  Safari and all iOS browsers (WebKit) draw Bangla in Kohinoor Bangla (Apple system font) or the bundled
  `frontend/app/fonts/NotoSansBengali.ttf` (SIL OFL 1.1, `LICENSE-NotoSansBengali.txt`), because WebKit draws
  NikoshBAN's য় incorrectly (v1.5).
  - Font files that ship with the app and **must be deployed with it**:
    - `frontend/app/fonts/NikoshBAN.ttf` (bundled into the frontend build), licence CC BY-NC-ND 3.0
      (`LICENSE-NikoshBAN.txt`);
    - `backend/assets/fonts/NikoshBAN.ttf`, `Tinos-Regular.ttf`, `Tinos-Bold.ttf` (copied to
      `backend/dist/assets/fonts/` by `npm run build`), licences in `LICENSE-NikoshBAN.txt` and `LICENSE-Tinos.txt`
      (SIL OFL 1.1). They are embedded in the PDF reports.
  - **Times New Roman is not in the repository** (a licensed Microsoft font): web pages and mails use the copy
    installed on the user's computer, or the next serif font if it is missing. PDF reports use Tinos, which has
    the same letter widths.
- **Icons**: the UI is text-only, except two icons in the top header (notification bell, profile).

## 2. Run locally (development)

Requirements: Node.js 24, PostgreSQL 16+ (macOS: `brew install node@24 postgresql@17`).

```bash
# 1. Databases (once, as the PostgreSQL admin):
#    CREATE ROLE bbs_meeting LOGIN PASSWORD '<strong password>';
#    CREATE DATABASE bbs_meeting      OWNER bbs_meeting;
#    CREATE DATABASE bbs_meeting_test OWNER bbs_meeting;

# 2. Backend
cd backend
npm install
cp .env.example .env              # fill in DB_PASSWORD, JWT secrets, SEED_SUPER_ADMIN_PASSWORD,
cp .env.test.example .env.test    # DEFAULT_OFFICER_PASSWORD (see backend/README.md §1.3)
npm run migration:run
npm run seed                      # designations, wings, super admin, officers from the git-ignored CSV
npm run start:dev                 # http://localhost:4000/api/v1, Swagger at /api/docs (SWC, no type check)
npm run typecheck:watch           # optional, own terminal: TypeScript errors while you work

# 3. Frontend (second terminal)
cd frontend
npm install
cp .env.example .env.local        # BACKEND_URL=http://localhost:4000
npm run dev                       # http://localhost:3000
```

Dev mode on a small machine (8 GB RAM):
- The backend dev server compiles with SWC and does **not** type-check; run `npm run typecheck` (once) or
  `npm run typecheck:watch` (own terminal) to see TypeScript errors. `npm run build` stays on `tsc` with type checks.
- `next dev` needs about 1–2 GB once every page has been opened. When you only work on the backend, stop it and,
  if you need the UI, run `npm run preview` in `frontend/` instead: one production build, then a small server
  (about 150 MB) on http://localhost:3000. It does not reload on frontend changes.
- The PDF browser (Chromium) starts only on the first PDF and closes after 5 minutes without a PDF.
- The OCR worker of "fill the form from the notice" (v1.21, tesseract.js) starts only on the first scanned
  notice, needs about 150–250 MB while it reads, and is stopped after 2 minutes without work.

### Reading notices (OCR, v1.21) — no system packages

`POST /meetings/notice-extract` reads PDF / JPEG / PNG notices (v1.22: no DOCX) with npm packages only, the same on macOS
and Ubuntu: **no** Homebrew / apt `tesseract` or `poppler` is needed.

| What | Package | Note |
|---|---|---|
| OCR | `tesseract.js` (WASM in a worker thread) | languages `ben` + `eng`, page mode "single column" (PSM 4), 60 s per page |
| Language data | in the repo: `backend/assets/tessdata/` | `ben.traineddata.gz` (1.4 MB) + `eng.traineddata.gz` (3.0 MB), Apache-2.0, see its README; loaded from disk, never downloaded |
| PDF | `pdfjs-dist` (legacy Node build) | text layer; for scans the embedded page image (no rendering) |
| PDF render (only when needed) | `@napi-rs/canvas` (prebuilt binary) | pages without a scanned image, e.g. Bijoy-font PDFs |

The file stays in memory and is dropped after the request; nothing is stored, no meeting is created.
At most 20 extractions per user per day.

### Reading notices with AI (optional, v1.21 part 2)

Admins can switch the reading method in **অ্যাডমিন → সেটিংস → "নোটিশ পড়ার পদ্ধতি"**: "নিজস্ব OCR" (default, free,
nothing leaves the office) or "AI" (Anthropic, `@anthropic-ai/sdk`, more accurate).
- Needs `ANTHROPIC_API_KEY` in `backend/.env` (never in git). Without it the AI option is disabled ("API key সেট করা নেই।").
- `NOTICE_AI_MODEL` (default `claude-haiku-5-5`), `NOTICE_AI_TIMEOUT_MS` (default `30000`).
- With AI on, **the notice content is sent to Anthropic** — get the office's approval first (docs/SECURITY.md).
  Only the notice is sent, never the officer list; matching stays on our server.
- Any AI error (no key, timeout, network, rate / spend limit, invalid JSON) falls back to the local OCR automatically;
  the form then shows "AI ব্যবহার করা যায়নি, নিজস্ব OCR দিয়ে পড়া হয়েছে।". The same file is not sent twice within an hour.

### Push notifications to the Android app (optional, v1.26)

Every bell notification also goes to the officer's phone (Firebase Cloud Messaging), including the meeting
reminders (a day before and within the last hour; bell + push, never e-mail). Without a key push is simply off and everything else works.
- Get a service-account key: Firebase console → Project settings → Service accounts → Generate new private key.
  Keep it **outside the repo**, e.g. `~/bbs-keys/firebase-admin.json` (`.gitignore` also blocks `firebase-admin*.json`
  and `google-services.json`, but never put it in the project folder).
- In `backend/.env` write the **expanded absolute path** (dotenv does not expand `~`):
  `FIREBASE_SERVICE_ACCOUNT_FILE=/Users/<you>/bbs-keys/firebase-admin.json` (print yours with `echo ~/bbs-keys/firebase-admin.json`).
- Restart `npm run start:dev`: the log says "Push notifications enabled", and `GET /api/v1/health` shows `"push": "enabled"`.
  An unset or unreadable path logs one "Push notifications disabled: …" warning (never the file content).
- Test from the app (user menu → "পরীক্ষামূলক বিজ্ঞপ্তি পাঠান") or Swagger: `POST /api/v1/devices` with a real app token,
  then `POST /api/v1/devices/test`. Tests never call Firebase (`firebase-admin` is mapped to `backend/test/mocks/`).

First login: `admin@bbs.gov.bd` with `SEED_SUPER_ADMIN_PASSWORD`; the app then asks for a new password.
Officers log in with their official email and the office default password (`DEFAULT_OFFICER_PASSWORD`).

## 3. Tests

| Where | Command | What |
|---|---|---|
| backend | `npm run lint` | ESLint + Prettier |
| backend | `npm run typecheck` / `npm run typecheck:watch` | TypeScript check of src + tests, once / in watch mode (the dev server does not type-check) |
| backend | `npm run test` | unit tests (Jest, mocks) |
| backend | `npm run test:e2e` | API end-to-end tests on the separate `bbs_meeting_test` database |
| frontend | `npm run lint` / `npm run typecheck` | ESLint / route types + TypeScript |
| frontend | `npm run build` | production build |
| frontend | `npm run test:e2e` | Playwright in Chromium and WebKit against the running backend (`MAIL_DRY_RUN=true`); needs `frontend/.env.e2e` with an admin login. Uses only test accounts ending in `@example.com` |

## 4. Production deployment (one Linux server)

> v1.22.1: the server may also be **Windows Server 2019 / 2022** — see [DEPLOY.md](DEPLOY.md) Part B
> (`deploy/windows/`). This section is the Ubuntu guide (DEPLOY.md Part A).

The example uses Ubuntu 24.04, the domain `meeting.bbs.gov.bd`, the system user `bbsmeeting` and the
folder `/opt/bbs-meeting`. Adjust names to your server.

### 4.1 Packages and user

```bash
sudo apt update
sudo apt install -y postgresql nginx certbot python3-certbot-nginx git
# Node.js 24 (NodeSource or the official tarball), then:
node -v                                   # v24.x
# Libraries headless Chrome needs for the PDF reports:
sudo apt install -y libnss3 libatk-bridge2.0-0 libgbm1 libxkbcommon0 libasound2t64 libgtk-3-0 fonts-noto-core
sudo adduser --system --group --home /opt/bbs-meeting bbsmeeting
```

The app runs as this normal user, never as root (the Chrome sandbox stays on).

### 4.2 PostgreSQL

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE bbs_meeting LOGIN PASSWORD '<strong password>';
CREATE DATABASE bbs_meeting OWNER bbs_meeting;
SQL
```

PostgreSQL listens only on localhost (default). No test database is needed on the server.

### 4.3 Get and build the code

```bash
sudo -u bbsmeeting -H bash
cd /opt/bbs-meeting
git clone https://github.com/tusherdd/meeting-MS-bbs.git app
cd app && git checkout v1.0

cd backend
npm ci
npx puppeteer browsers install chrome    # Chrome for PDFs (in ~/.cache/puppeteer of this user)
cp .env.example .env && chmod 600 .env   # then edit, see 4.4
npm run build                             # also copies assets/fonts/ (NikoshBAN, Tinos) to dist/assets/fonts/
                                          # and (v1.21) assets/tessdata/ (OCR language data) to dist/assets/tessdata/

cd ../frontend
npm ci
echo "BACKEND_URL=http://127.0.0.1:4000" > .env.local
npm run build                             # output: .next/standalone (v1.22.1: also copies public/ and .next/static/ into it)
```

### 4.4 Backend settings (`backend/.env`)

| Variable | Production value |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` | `4000` (only reachable through nginx) |
| `APP_URL` | `https://meeting.bbs.gov.bd` |
| `FRONTEND_URL`, `CORS_ORIGINS` | `https://meeting.bbs.gov.bd` |
| `DB_*` | the database from 4.2 |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | two different values from `openssl rand -base64 48` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | the office SMTP server |
| `MAIL_DRY_RUN` | `false` (mail is really sent; must be set explicitly in production) |
| `SCHEDULER_ENABLED` | `true` (mail worker, cleanups, auto-complete) |
| `UPLOAD_DIR` | `/opt/bbs-meeting/uploads` (outside the code folder; create it, owned by `bbsmeeting`) |
| `DECISION_UPLOAD_DIR` | `/opt/bbs-meeting/decisions` (v1.11, meeting minutes files; v1.13 also the meeting notices in `notices/`; see below) |
| `TRUST_PROXY` | `true` behind nginx (or `1` = one proxy hop) so rate limits and the audit log see the real client IP |
| `THROTTLE_LIMIT`, `THROTTLE_USER_LIMIT` | defaults 100 per IP / 300 per logged-in user per minute |
| `SWAGGER_ENABLED` | `false` (or `true` with `SWAGGER_USER` / `SWAGGER_PASSWORD`) |
| `SEED_SUPER_ADMIN_PASSWORD` | initial password of `admin@bbs.gov.bd` (only used by the seed) |
| `DEFAULT_OFFICER_PASSWORD` | the office default officer password (letters + digits, ≥ 8). Never commit or mail it |
| `ANTHROPIC_API_KEY` | optional (v1.21 part 2): only when the office approved AI notice reading; empty = AI unavailable. Never commit it |
| `NOTICE_AI_MODEL`, `NOTICE_AI_TIMEOUT_MS` | defaults `claude-haiku-5-5` / `30000` |
| `FIREBASE_SERVICE_ACCOUNT_FILE` | optional (v1.26): absolute path of the Firebase service-account JSON for push; readable only by the service user; empty = push off. Needs outbound HTTPS to `fcm.googleapis.com` and `oauth2.googleapis.com` |

The API refuses to start with unsafe production settings (weak secrets, http URLs, localhost in CORS,
`MAIL_DRY_RUN` not set, Swagger without basic auth).

**Meeting minutes and notice files (v1.11 / v1.13, `DECISION_UPLOAD_DIR`).** Private files (PDF, JPEG, PNG, max 5 MB each since v1.22; DOCX files uploaded before v1.22 stay downloadable; notices in `notices/`): they are only
sent through the logged-in API, never by nginx or as static files.
- Put the folder on **persistent storage** (not a temporary or container-only disk) and **include it in the
  backups** (§4.8). It must not be inside `UPLOAD_DIR` (the API refuses to start otherwise).
- Make it **writable only by the app user**:
  `sudo install -d -o bbsmeeting -g bbsmeeting -m 700 /opt/bbs-meeting/decisions` (the API also creates
  folders with mode 700 and files with mode 600).
- nginx `client_max_body_size` **`6m`** (v1.22.1: every upload is one file of at most 5 MB per request, plus form
  overhead; IIS and Caddy use the same 6 MB; §4.7).

### 4.5 Migrations and seed

```bash
cd /opt/bbs-meeting/app/backend
npm run migration:run:prod      # uses dist/database/data-source.js
# Officer list: copy officers.csv to src/database/seeds/data/ (scp; never into git), then:
npm run seed                    # idempotent; prints created / skipped / existing
npm prune --omit=dev            # v1.22.1: last step, removes the dev tools (seed needs them: run it before)
```

### 4.6 systemd services

> v1.22.1: the maintained files are `deploy/linux/` (`<SERVER_USER>` placeholder, `EnvironmentFile`, `RestartSec`);
> `backend/.env` from `deploy/backend.env.production.example`. The blocks below show the idea.

`/etc/systemd/system/bbs-meeting-api.service`:

```ini
[Unit]
Description=BBS Meeting API
After=network.target postgresql.service

[Service]
User=bbsmeeting
WorkingDirectory=/opt/bbs-meeting/app/backend
ExecStart=/usr/bin/node dist/main.js
Restart=on-failure
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

`/etc/systemd/system/bbs-meeting-web.service`:

```ini
[Unit]
Description=BBS Meeting frontend
After=network.target bbs-meeting-api.service

[Service]
User=bbsmeeting
WorkingDirectory=/opt/bbs-meeting/app/frontend/.next/standalone
Environment=NODE_ENV=production PORT=3000 HOSTNAME=127.0.0.1
ExecStart=/usr/bin/node server.js
Restart=on-failure
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now bbs-meeting-api bbs-meeting-web
journalctl -u bbs-meeting-api -f          # logs (never contain passwords, tokens or request bodies)
```

### 4.7 nginx with HTTPS (one domain)

> v1.22.1: use `deploy/linux/nginx-bbs-meeting.conf` (`<DOMAIN>` placeholder). nginx does not start with a
> `listen 443 ssl` block that has no certificate yet, so get it first with `certbot certonly --standalone` (see the
> file header) instead of `certbot --nginx` below.

`/etc/nginx/sites-available/bbs-meeting`:

```nginx
server {
    listen 80;
    server_name meeting.bbs.gov.bd;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name meeting.bbs.gov.bd;
    # certbot fills in ssl_certificate / ssl_certificate_key

    client_max_body_size 6m;               # v1.22.1: one file of at most 5 MB per request + form overhead (same as IIS / Caddy)

    location /api/v1/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;            # PDF rendering takes up to 30 s
    }

    # v1.21: reading a scanned notice (OCR, up to 60 s per page, 2 pages) may take longer.
    location = /api/v1/meetings/notice-extract {
        proxy_pass http://127.0.0.1:4000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 180s;
    }

    location /uploads/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_set_header Host $host;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/bbs-meeting /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d meeting.bbs.gov.bd   # HTTPS certificate with automatic renewal
```

The backend sends HSTS and its own CSP in production; the frontend sends its CSP and security
headers from `next.config.ts`.

### 4.8 Daily backup (v1.23)

Database dump every night (kept 14 days) and ONE file mirror `/var/backups/bbs-meeting/files` that copies only new or
changed files; files gone from the server stay 30 days in `files/_deleted/<date>/`. Script
`deploy/linux/bbs-meeting-backup.sh` (its header explains the rules), cron `deploy/linux/bbs-meeting-backup.cron`:

```bash
sudo install -m 750 deploy/linux/bbs-meeting-backup.sh /usr/local/sbin/bbs-meeting-backup
sudo cp deploy/linux/bbs-meeting-backup.cron /etc/cron.d/bbs-meeting-backup
sudo /usr/local/sbin/bbs-meeting-backup && tail -1 /var/backups/bbs-meeting/backup.log
# Restore and restore test: deploy/restore.md
```

Copy the backup folder to a second machine regularly.

### 4.9 First login

1. Open `https://meeting.bbs.gov.bd` and log in as `admin@bbs.gov.bd` with `SEED_SUPER_ADMIN_PASSWORD`.
2. The app requires a new password first (only the super admin is forced to change it).
3. Under **অ্যাডমিন**, check designations and wings, then promote one or two officers to ADMIN.
4. Tell the officers the default password through the office (never by mail). Admins can see who still
   uses it: **কর্মকর্তা → Default Password: Default Password-এ আছেন**.

### 4.10 Update to a new version (checklist)

1. Read the release notes / `git log` for migrations and new `.env` variables.
2. Back up first: run the `pg_dump` line from 4.8 by hand.
3. `cd /opt/bbs-meeting/app && git fetch --tags && git checkout <new tag>`
4. Backend: `cd backend && npm ci && npm run build && npm run migration:run:prod && npm prune --omit=dev`
   (check that `dist/assets/fonts/` has `NikoshBAN.ttf` and the two `Tinos-*.ttf` files: the PDF reports need them;
   since v1.21 the OCR reads `ben.traineddata.gz` / `eng.traineddata.gz` from `dist/assets/tessdata/` or `backend/assets/tessdata/`)
5. Add any new variables from `backend/.env.example` to `backend/.env`.
   v1.21: add the `notice-extract` location with `proxy_read_timeout 180s` to the nginx site (4.7), then `sudo nginx -t && sudo systemctl reload nginx`.
6. Frontend: `cd ../frontend && npm ci && npm run build` (copies `public/` and `.next/static/` into `.next/standalone/`)
7. `sudo systemctl restart bbs-meeting-api bbs-meeting-web`
8. Check: `curl -s https://meeting.bbs.gov.bd/api/v1/health` shows `"status":"ok"`; log in; open a report PDF.
9. If something is wrong: check out the previous tag, rebuild, restart; restore the database dump only if a
   migration damaged data (`npm run migration:revert` undoes the last migration).
