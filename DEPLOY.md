# Deployment

The production server is not decided yet: **Ubuntu** (Part A) or **Windows Server 2019 / 2022** (Part B).
Both are supported with the same code. Files: `deploy/linux/`, `deploy/windows/`, restore: `deploy/restore.md`.

## Rules for both systems

**Backend build order** — `npm ci` installs the dev tools too (TypeScript and Nest CLI for the build, `ts-node` for
the seed); remove them at the end:

```
npm ci  →  npm run build  →  npm run migration:run:prod  →  npm run seed (only when needed)  →  npm prune --omit=dev
```

- `npm run seed` and `npm run users:apply-default-password` run through `ts-node` (dev): run them **before**
  `npm prune --omit=dev`. Later: `npm ci` again first (brings the dev tools back), then prune again.
- `migration:run:prod` uses `dist/` and `typeorm` (a normal dependency): it also works after the prune.
  Undo the last migration after a prune: `npx typeorm -d dist/database/data-source.js migration:revert`.
- Frontend: `npm ci` → `npm run build`. Since v1.22.1 `npm run build` also copies `public/` and `.next/static/` into
  `.next/standalone/` (`scripts/standalone-assets.mjs`, works on every OS); the server runs
  `.next/standalone/server.js` with its own `node_modules`.
- Production dependencies are checked with `npm audit --omit=dev` (state in `docs/progress/v1.22.1.md`).

**Test tools never run on the server** — `vitest` (frontend unit tests), `jest` and `@playwright/test` are dev
dependencies only. They are never started on the server and are not in any production build: backend `dist/` has no
tests, frontend `.next/standalone/` has no `e2e/`, `tests/` or test runner. The open `npm audit` findings in `vitest`
therefore do not reach production (frontend `npm audit --omit=dev`: 0).

**Only 80 / 443 open** — the backend (4000), the frontend (3000) and PostgreSQL (5432) listen on `127.0.0.1` only and
are never reachable from the network. Remote admin (SSH / RDP) only from the office network.

**New secrets on the server** — never copy `.env` from a development computer. Generate new values for
`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, the DB password, `SEED_SUPER_ADMIN_PASSWORD`; `DEFAULT_OFFICER_PASSWORD`
is the office's announced value. Never commit, mail or log them.

---

# Part A: Ubuntu

The full step-by-step guide is [README.md §4](README.md#4-production-deployment-one-linux-server); the config files
from it are in `deploy/linux/` (systemd units, nginx site, backup cron). Short order:

1. Packages, user `bbsmeeting`, Node.js 24, Chrome libraries (README §4.1); PostgreSQL role + database (§4.2).
2. `git clone` to `/opt/bbs-meeting/app`, checkout the release tag (§4.3).
3. `backend/.env` from `backend/.env.example` with NEW secrets, `chmod 600` (§4.4).
4. Backend: `npm ci` → `npx puppeteer browsers install chrome` → `npm run build` → `npm run migration:run:prod`
   → `npm run seed` (§4.5) → `npm prune --omit=dev`. Frontend: `npm ci` → `npm run build`.
5. `sudo cp deploy/linux/bbs-meeting-*.service /etc/systemd/system/` → `sudo systemctl daemon-reload` →
   `sudo systemctl enable --now bbs-meeting-api bbs-meeting-web` (§4.6).
6. nginx: `deploy/linux/nginx-bbs-meeting.conf` → `/etc/nginx/sites-available/bbs-meeting`, certbot (§4.7).
7. Firewall:
   ```bash
   sudo ufw default deny incoming && sudo ufw default allow outgoing
   sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
   sudo ufw allow from <office network, e.g. 10.10.0.0/16> to any port 22 proto tcp
   sudo ufw enable && sudo ufw status verbose
   ```
8. Backups: `deploy/linux/bbs-meeting-backup.cron` → `/etc/cron.d/bbs-meeting-backup` (§4.8); restore:
   `deploy/restore.md`.
9. First login (§4.9); update checklist (§4.10, then `npm prune --omit=dev` after the backend build); rollback:
   previous tag, same build steps; restore the database only if a migration damaged data.

---

# Part B: Windows Server (2019 / 2022)

সব command **Administrator PowerShell** এ চালাবেন (Start → PowerShell → Run as administrator)।
উদাহরণের folder: code `C:\bbs-meeting\app`, data `C:\bbs-meeting\{uploads,decisions,logs,backups,secrets}`।
Domain উদাহরণ `meeting.bbs.gov.bd` — আসল নাম দিন।

> **WSL2 বিকল্প:** IT অনুমতি দিলে Windows Server **2022** এ WSL2 Ubuntu তে Part A অনুযায়ী চালানো যায়
> (Server 2019 এ শুধু WSL1, সেটা চলবে না)। তবে WSL নিজে থেকে boot এ চালু হয় না, তাই আলাদা ব্যবস্থা লাগে।
> সাধারণভাবে নিচের native Windows পদ্ধতিই সহজ।

## B1. Folder

```powershell
'uploads','decisions','logs','backups','secrets' | ForEach-Object { New-Item -ItemType Directory -Force "C:\bbs-meeting\$_" }
# secrets: শুধু SYSTEM আর Administrators
icacls C:\bbs-meeting\secrets /inheritance:r /grant:r "SYSTEM:(OI)(CI)F" "Administrators:(OI)(CI)F"
```

## B2. Node.js (development এর মতো একই version: 24.11.1)

```powershell
$v = '24.11.1'
Invoke-WebRequest "https://nodejs.org/dist/v$v/node-v$v-x64.msi" -OutFile "$env:TEMP\node.msi"
Start-Process msiexec.exe -Wait -ArgumentList "/i `"$env:TEMP\node.msi`" /qn"
# নতুন PowerShell window খুলে দেখুন:
node -v      # v24.11.1
npm -v
```

## B3. PostgreSQL 17

1. EDB এর Windows installer (postgresql.org → Download → Windows) চালান। Component: Server + Command Line Tools
   (pgAdmin লাগলে নিন)। Port `5432`। `postgres` superuser এর জন্য একটা **নতুন শক্ত password** দিন।
2. App এর জন্য আলাদা database user, **নতুন শক্ত password** সহ (password টাইপ করবেন prompt এ, command এ নয়):

```powershell
$pg = 'C:\Program Files\PostgreSQL\17\bin'
& "$pg\psql.exe" -h 127.0.0.1 -U postgres -c "CREATE ROLE bbs_meeting LOGIN;"
& "$pg\psql.exe" -h 127.0.0.1 -U postgres -c "\password bbs_meeting"
& "$pg\psql.exe" -h 127.0.0.1 -U postgres -c "CREATE DATABASE bbs_meeting OWNER bbs_meeting;"
```

3. শুধু localhost: `C:\Program Files\PostgreSQL\17\data\postgresql.conf` এ `listen_addresses = 'localhost'`;
   `pg_hba.conf` এ শুধু `127.0.0.1/32` আর `::1/128` লাইন (`scram-sha-256`), বাকি host লাইন মুছুন। তারপর:

```powershell
Restart-Service postgresql-x64-17
```

## B4. Git + deploy key (শুধু পড়ার অনুমতি)

```powershell
# Git for Windows install করুন (git-scm.com), তারপর নতুন PowerShell:
ssh-keygen -t ed25519 -C "bbs-meeting-server" -f C:\bbs-meeting\secrets\deploy_key
# passphrase: খালি রাখতে পারেন (ফাইলটা শুধু Administrators পড়তে পারে)
Get-Content C:\bbs-meeting\secrets\deploy_key.pub
```

GitHub → repository → Settings → Deploy keys → Add key → ওপরের `.pub` লেখা দিন, **Allow write access বন্ধ**।

```powershell
git -c core.sshCommand="ssh -i C:/bbs-meeting/secrets/deploy_key" clone git@github.com:tusherdd/meeting-MS-bbs.git C:\bbs-meeting\app
cd C:\bbs-meeting\app
git config core.sshCommand "ssh -i C:/bbs-meeting/secrets/deploy_key"
git checkout <release tag>
```

## B5. `.env` (example থেকে, নতুন secret দিয়ে)

```powershell
cd C:\bbs-meeting\app\backend
Copy-Item .env.example .env
# প্রতিটা secret এর জন্য আলাদা করে চালান, ফলাফল .env এ বসান (কোথাও save / mail করবেন না):
$b = New-Object byte[] 48; (New-Object Security.Cryptography.RNGCryptoServiceProvider).GetBytes($b); [Convert]::ToBase64String($b)
notepad .env
```

`.env` এ production মান (পুরো তালিকা README §4.4):

| Variable | মান |
|---|---|
| `NODE_ENV` | `production` |
| `APP_URL`, `FRONTEND_URL`, `CORS_ORIGINS` | `https://meeting.bbs.gov.bd` |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_NAME` | `127.0.0.1` / `5432` / `bbs_meeting` / `bbs_meeting` |
| `DB_PASSWORD` | B3 এর নতুন password |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | ওপরের command এর দুটো **আলাদা** নতুন মান |
| `UPLOAD_DIR` | `C:/bbs-meeting/uploads` |
| `DECISION_UPLOAD_DIR` | `C:/bbs-meeting/decisions` |
| `TRUST_PROXY` | `1` (IIS বা Caddy পেছনে) |
| `MAIL_DRY_RUN` / `SCHEDULER_ENABLED` / `SWAGGER_ENABLED` | `false` / `true` / `false` |
| SMTP, `SEED_SUPER_ADMIN_PASSWORD`, `DEFAULT_OFFICER_PASSWORD`, `ANTHROPIC_API_KEY` | README §4.4 অনুযায়ী |

Path এ `/` ব্যবহার করুন (`C:/...`), Windows এ এটা ঠিকমতো চলে। Frontend:

```powershell
Set-Content C:\bbs-meeting\app\frontend\.env.local "BACKEND_URL=http://127.0.0.1:4000"
```

## B6. Build → migration → seed → prune

```powershell
cd C:\bbs-meeting\app\backend
npm ci                          # PDF এর Chrome নিজে থেকে backend\.cache\puppeteer এ আসে (.puppeteerrc.cjs)
npm run build
Test-Path dist\assets\fonts\NikoshBAN.ttf, dist\assets\tessdata\ben.traineddata.gz   # দুটোই True
npm run migration:run:prod
# Officer list: officers.csv → src\database\seeds\data\ (git এ কখনো নয়), তারপর:
npm run seed
npm prune --omit=dev

cd ..\frontend
npm ci
npm run build                   # public\ আর .next\static\ নিজে থেকে .next\standalone\ এ কপি হয়
```

Chrome না এলে (`npm ci` এর সময় internet ছিল না): `cd backend; npx puppeteer browsers install chrome`।
OCR এর ভাষা ফাইল code এর সাথেই আছে (`backend\assets\tessdata`), কিছু install লাগে না।

## B7. Windows Service (NSSM)

NSSM 2.24 (nssm.cc) নামিয়ে `C:\tools\nssm\` এ রাখুন। তারপর:

```powershell
cd C:\bbs-meeting\app\deploy\windows
.\install-services.ps1 -NssmPath C:\tools\nssm\win64\nssm.exe
```

Script যা করে: `bbsmeeting` নামে local account (Administrator নয়) বানায় — **নতুন শক্ত password** চাইবে;
`bbs-meeting-api` আর `bbs-meeting-web` service বানায় (automatic start, crash হলে ৫ সেকেন্ড পরে আবার চালু,
log `C:\bbs-meeting\logs` এ, 10 MB এ নতুন ফাইল); account কে শুধু দরকারি folder এর অনুমতি দেয়;
`backend\.env` শুধু SYSTEM, Administrators আর `bbsmeeting` পড়তে পারে। সরাতে: `.\uninstall-services.ps1`।

## B8. Reverse proxy — দুটোর একটা বেছে নিন

**বিকল্প ১: IIS**

```powershell
Install-WindowsFeature Web-Server, Web-Mgmt-Console
# Microsoft থেকে "URL Rewrite 2.1" আর "Application Request Routing 3.0" install করুন
New-Item -ItemType Directory -Force C:\inetpub\bbs-meeting
Copy-Item C:\bbs-meeting\app\deploy\windows\web.config.example C:\inetpub\bbs-meeting\web.config
```

তারপর `web.config.example` এর ওপরের দুটো `appcmd` লাইন একবার চালান (proxy চালু, Host header, 180 সেকেন্ড
timeout, X-Forwarded-Proto)। IIS Manager এ site `C:\inetpub\bbs-meeting`, binding http 80 আর https 443
(office এর certificate)। Default Web Site বন্ধ করুন। Upload সীমা 6 MB ফাইলেই দেওয়া আছে।

**বিকল্প ২: Caddy (automatic HTTPS)**

```powershell
New-Item -ItemType Directory -Force C:\caddy
# caddyserver.com থেকে Windows amd64 এর caddy.exe → C:\caddy\caddy.exe
Copy-Item C:\bbs-meeting\app\deploy\windows\Caddyfile.example C:\caddy\Caddyfile
C:\caddy\caddy.exe validate --config C:\caddy\Caddyfile
$nssm = 'C:\tools\nssm\win64\nssm.exe'
& $nssm install caddy C:\caddy\caddy.exe run --config C:\caddy\Caddyfile
& $nssm set caddy AppDirectory C:\caddy
& $nssm set caddy ObjectName "NT AUTHORITY\LocalService"
& $nssm set caddy AppStdout C:\bbs-meeting\logs\caddy.out.log
& $nssm set caddy AppStderr C:\bbs-meeting\logs\caddy.err.log
icacls C:\caddy /grant "LocalService:(OI)(CI)RX"
& $nssm start caddy
```

Automatic HTTPS এর জন্য domain এর public DNS আর internet থেকে 80/443 খোলা লাগে; শুধু office network হলে
Caddyfile এর মন্তব্য অনুযায়ী office certificate দিন। Upload সীমা (6 MB) আর notice-extract এর 180 সেকেন্ড Caddyfile এ আছে।

## B9. Firewall

```powershell
cd C:\bbs-meeting\app\deploy\windows
.\firewall.ps1 -OfficeNetwork 10.10.0.0/16      # office network এর আসল range দিন
```

শুধু 80/443 খোলা; RDP (3389) শুধু office network থেকে; 3000, 4000, 5432 বাইরে থেকে বন্ধ।
PostgreSQL কখনো public নয় (B3: শুধু localhost)।

## B10. Smoke check

```powershell
Get-Service bbs-meeting-api, bbs-meeting-web           # দুটোই Running
Invoke-RestMethod http://127.0.0.1:4000/api/v1/health   # status = ok
Get-Content C:\bbs-meeting\logs\bbs-meeting-api.err.log -Tail 20
```

অন্য একটা office কম্পিউটারের browser থেকে `https://meeting.bbs.gov.bd`: Login → একটা সভা খুলুন → নোটিশ upload
(PDF) → "নোটিশ থেকে পূরণ করুন" → একটা রিপোর্ট PDF দেখুন → profile photo বদলান।
প্রথম Login এর নিয়ম README §4.9।

## B11. নতুন version এ update

Windows চলমান program এর ফাইল আটকে রাখে, তাই **আগে service বন্ধ** করুন।

```powershell
# 1. আগে backup (B13 এর script একবার হাতে)
powershell -NoProfile -ExecutionPolicy Bypass -File C:\bbs-meeting\app\deploy\windows\backup.ps1
# 2. Code
cd C:\bbs-meeting\app
git fetch --tags
git checkout <new tag>
# 3. বন্ধ → build → চালু
Stop-Service bbs-meeting-web, bbs-meeting-api
cd backend
npm ci
npm run build
npm run migration:run:prod
npm prune --omit=dev
cd ..\frontend
npm ci
npm run build
Start-Service bbs-meeting-api, bbs-meeting-web
```

একটা একটা করে চালান; কোনোটায় `ERR!` / error এলে **থামুন**, পরেরটা চালাবেন না (PowerShell 5.1 এ `&&` নেই,
আর `;` ভুলের পরেও চালিয়ে যায়)। Release note এ নতুন `.env` variable থাকলে `backend\.env` এ যোগ করুন। তারপর B10 এর smoke check।

## B12. Rollback (নতুন version এ সমস্যা হলে)

```powershell
cd C:\bbs-meeting\app
git checkout <previous tag>
Stop-Service bbs-meeting-web, bbs-meeting-api
cd backend
npm ci
npm run build
npm prune --omit=dev
cd ..\frontend
npm ci
npm run build
Start-Service bbs-meeting-api, bbs-meeting-web
```

নতুন version এ migration থাকলে আর সেটা data নষ্ট করলে: checkout এর **আগে** নতুন code দিয়ে
`npx typeorm -d dist/database/data-source.js migration:revert` (backend folder এ), অথবা B11 এর backup থেকে
restore (`deploy/restore.md`)।

## B13. Backup (প্রতিদিন, 14 দিন রাখা হয়)

Database এর password script এ থাকে না; থাকে একটা সুরক্ষিত ফাইলে:

```powershell
notepad C:\bbs-meeting\secrets\pgpass.conf
# একটা লাইন:  127.0.0.1:5432:bbs_meeting:bbs_meeting:<B3 এর DB password>
```

প্রতিদিন রাত 2:30 এ SYSTEM হিসেবে চালানো (Task Scheduler):

```powershell
$action  = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\bbs-meeting\app\deploy\windows\backup.ps1'
$trigger = New-ScheduledTaskTrigger -Daily -At 2:30am
$setting = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName 'BBS Meeting backup' -Action $action -Trigger $trigger -Settings $setting -User 'SYSTEM' -RunLevel Highest
Start-ScheduledTask -TaskName 'BBS Meeting backup'
Get-Content C:\bbs-meeting\backups\backup.log -Tail 3      # "OK ..." দেখা উচিত
```

ফল: `C:\bbs-meeting\backups\bbs_meeting-YYYY-MM-DD.dump` (pg_dump custom format) আর `uploads-YYYY-MM-DD.zip`
(`uploads` + `decisions`)। `backups` folder নিয়মিত অন্য disk / অন্য কম্পিউটারে কপি করুন।
Restore আর তিন মাসে একবার restore test: `deploy/restore.md`।
