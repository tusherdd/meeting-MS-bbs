# Deployment

The production server is not decided yet: **Ubuntu** (Part A) or **Windows Server 2016 / 2019 / 2022** (Part B; the
first real deployment ran on Server 2016, v1.23).
Both are supported with the same code. Files: `deploy/linux/`, `deploy/windows/`, restore: `deploy/restore.md`.

## Rules for both systems

**Backend order — always this, on every install and update:**

```
npm ci  →  npm run build  →  npm run migration:run:prod  →  npm run seed (only when needed)  →  npm prune --omit=dev
```

Why this order:
1. `npm ci` installs exactly the lockfile, **including the dev tools**: TypeScript / Nest CLI for the build and
   `ts-node` for the seed.
2. `npm run build` needs those dev tools and creates `dist/` (with fonts and OCR data in `dist/assets/`).
3. `npm run migration:run:prod` brings the database schema to the version of the new code **before** the app
   starts; it uses `dist/` and `typeorm` (a normal dependency).
4. `npm run seed` needs the migrated tables and still needs `ts-node` → after the migration, before the prune.
   Since v1.26 it refuses to run on a production database that already has users (officers change their own login
   email, and the seed matches by login email); only `npm run seed -- --force` overrides that — avoid it on a live server.
   Same for `npm run users:apply-default-password`.
5. `npm prune --omit=dev` comes **last**: it removes compilers and test tools from the server (smaller, less to
   attack). Later commands that need them start with `npm ci` again.

After a prune, undo the last migration with `npx typeorm -d dist/database/data-source.js migration:revert`.
Frontend: `npm ci` → `npm run build` (copies `public/` and `.next/static/` into `.next/standalone/` itself, every OS);
the server runs `.next/standalone/server.js` with its own small `node_modules`.

**Settings files** — `backend/.env` from `deploy/backend.env.production.example`, `frontend/.env.local` from
`deploy/frontend.env.production.example` (every variable with a one-line comment, no real values). Generate NEW
secrets on the server (Linux `openssl rand -base64 48`; Windows: the PowerShell line in the example file); never copy
`.env` from a development computer, never commit, mail or log it. Generate **every** secret with that command —
`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DB_PASSWORD` and (only if Swagger is on) `SWAGGER_PASSWORD`; the API checks
the 32-character minimum only for the two JWT secrets, but the DB and Swagger passwords must be just as long and random. The API refuses to start in production with a
missing / placeholder / too short secret, `E2E_TEST_HOOKS=true` or a `MAIL_REDIRECT_TO`.

**`officers.csv` is personal data** (names, emails, phone numbers). Copy it only over an encrypted, admin-only way
(Linux: `scp` to the server; Windows: RDP drive / admin share to an Administrators-only folder), never mail it,
never put it into git (`seeds/data/` is git-ignored). Put it into `backend/src/database/seeds/data/`, run
`npm run seed`, check the output, then **delete it** from the server (and from the copy source if it was temporary).

**Test tools never run on the server** — `vitest`, `jest` and `@playwright/test` are dev dependencies only; no
production build contains tests (backend `dist/`, frontend `.next/standalone/`). The open `npm audit` findings in
`vitest` do not reach production (frontend `npm audit --omit=dev`: 0).

**Only 80 / 443 open** — the backend (4000), the frontend (3000) and PostgreSQL (5432) listen on `127.0.0.1` only and
are never reachable from the network. Remote admin (SSH / RDP) only from the office network.

**Smoke check** after every install, update or rollback: `GET /api/v1/health` on the server answers
`"status":"ok"` with `"database":{"status":"up", …}` (HTTP 200; 503 = database down), then in a browser from an
office PC: log in, open a meeting and its notice, upload a PDF notice, open a report PDF.

---

# Part A: Ubuntu

Details: [README.md §4](README.md#4-production-deployment-one-linux-server). Files: `deploy/linux/` (replace
`<SERVER_USER>` with the app account, e.g. `bbsmeeting`, and `<DOMAIN>` with the site name). Never run the app as root.

**A1. Server, Node, PostgreSQL** — packages, user `bbsmeeting`, Node.js 24 (same version as development), Chrome
libraries (README §4.1); PostgreSQL role `bbs_meeting` with a NEW strong password + database (§4.2).

**A2. Code and settings**

```bash
sudo -u bbsmeeting -H bash
cd /opt/bbs-meeting && git clone https://github.com/tusherdd/meeting-MS-bbs.git app
cd app && git checkout <release tag>
cp deploy/backend.env.production.example backend/.env && chmod 600 backend/.env
openssl rand -base64 48        # once per secret; paste into backend/.env (nano backend/.env)
cp deploy/frontend.env.production.example frontend/.env.local
```

**A3. Build (order and reasons: see "Rules")**

```bash
cd /opt/bbs-meeting/app/backend
npm ci
npx puppeteer browsers install chrome         # Chrome for the PDFs, in ~/.cache/puppeteer of bbsmeeting
npm run build
npm run migration:run:prod
# officers.csv (personal data): scp it to src/database/seeds/data/, then
npm run seed
shred -u src/database/seeds/data/officers.csv # delete after the import
npm prune --omit=dev
cd ../frontend && npm ci && npm run build
```

**A4. Services** — as root:

```bash
sudo cp /opt/bbs-meeting/app/deploy/linux/bbs-meeting-*.service /etc/systemd/system/
sudo sed -i 's/<SERVER_USER>/bbsmeeting/g' /etc/systemd/system/bbs-meeting-*.service
sudo systemctl daemon-reload && sudo systemctl enable --now bbs-meeting-api bbs-meeting-web
journalctl -u bbs-meeting-api -n 50           # logs never contain passwords, tokens or request bodies
```

**A5. nginx + HTTPS** — `deploy/linux/nginx-bbs-meeting.conf` → `/etc/nginx/sites-available/bbs-meeting`,
replace `<DOMAIN>`, get the certificate first (`certbot certonly --standalone`, commands in the file header), remove
the `#` of the two `ssl_certificate` lines, `sudo ln -s /etc/nginx/sites-available/bbs-meeting /etc/nginx/sites-enabled/`,
`sudo nginx -t && sudo systemctl reload nginx`. notice-extract has `proxy_read_timeout 180s`.

**A6. Firewall**

```bash
sudo ufw default deny incoming && sudo ufw default allow outgoing
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw allow from <office network, e.g. 10.10.0.0/16> to any port 22 proto tcp
sudo ufw enable && sudo ufw status verbose
```

**A7. Backups** (v1.23) — script `deploy/linux/bbs-meeting-backup.sh` + cron `deploy/linux/bbs-meeting-backup.cron`:
database dump every night (14 days) and ONE file mirror `/var/backups/bbs-meeting/files` that copies only new or
changed files (rsync); files gone from the server stay 30 days in `files/_deleted/<date>/` (script header).

```bash
sudo install -m 750 deploy/linux/bbs-meeting-backup.sh /usr/local/sbin/bbs-meeting-backup
sudo cp deploy/linux/bbs-meeting-backup.cron /etc/cron.d/bbs-meeting-backup
sudo /usr/local/sbin/bbs-meeting-backup && tail -1 /var/backups/bbs-meeting/backup.log   # "OK  dump …"
```

Copy `/var/backups/bbs-meeting` to a second machine regularly. Restore: `deploy/restore.md`.

**A8. Smoke check**

```bash
systemctl is-active bbs-meeting-api bbs-meeting-web          # active active
curl -s http://127.0.0.1:4000/api/v1/health                  # "status":"ok" … "database":{"status":"up"
curl -sI https://<DOMAIN>/ | head -1                         # HTTP/2 200 (or a redirect to /login)
```

Then the browser checks from "Rules". First login: README §4.9.

**A9. Update to a new tag**

```bash
sudo -u postgres pg_dump -Fc bbs_meeting > /var/backups/bbs-meeting/before-update-$(date +%F).dump   # backup first
cd /opt/bbs-meeting/app && git fetch --tags && git checkout <new tag>
cd backend && npm ci && npm run build && npm run migration:run:prod && npm prune --omit=dev
cd ../frontend && npm ci && npm run build
sudo systemctl restart bbs-meeting-api bbs-meeting-web
```

New variables from the release notes → `backend/.env`. Then A8.

**A10. Rollback to the previous tag**

```bash
cd /opt/bbs-meeting/app/backend
# only if the new tag added a migration that must be undone — BEFORE switching the code:
npx typeorm -d dist/database/data-source.js migration:revert
cd .. && git checkout <previous tag>
cd backend && npm ci && npm run build && npm prune --omit=dev
cd ../frontend && npm ci && npm run build
sudo systemctl restart bbs-meeting-api bbs-meeting-web
```

Then A8. Restore the database from the A9 dump only if a migration damaged data (`deploy/restore.md`).

---

# Part B: Windows Server (2016 / 2019 / 2022)

সব command **Administrator PowerShell** এ চালাবেন (Start → PowerShell → Run as administrator)।
Server এর folder (v1.25, আসল deploy এর মতো): code `C:\bbs\app`, tools `C:\bbs\tools` (`nssm.exe`), deploy key `C:\bbs\keys`,
IIS site folder `C:\bbs\iis-site`; data `F:\bbs\{uploads,decisions,logs,backups,secrets}` (`uploads` আর `decisions` পাশাপাশি)।
Service `bbs-meeting-api` / `bbs-meeting-web`, account `bbsmeeting`, IIS site `bbs-meeting`।
Domain উদাহরণ `meeting.bbs.gov.bd` — আসল নাম দিন।

> **WSL2 বিকল্প:** IT অনুমতি দিলে Windows Server **2022** এ WSL2 Ubuntu তে Part A অনুযায়ী চালানো যায়
> (Server 2019 এ শুধু WSL1, সেটা চলবে না)। তবে WSL নিজে থেকে boot এ চালু হয় না, তাই আলাদা ব্যবস্থা লাগে।
> সাধারণভাবে নিচের native Windows পদ্ধতিই সহজ।

## B0. শুরুর আগে (v1.23: Windows Server 2016 এ শেখা)

**Machine PATH:** কিছু server এ এই দুটো folder machine PATH এ থাকে না। তখন service, Task Scheduler আর অনেক script
ভেঙে যায় (`powershell.exe` বা `wmic` খুঁজে পায় না)। দেখে নিন:

```powershell
$path = [Environment]::GetEnvironmentVariable('Path', 'Machine') -split ';'
'C:\Windows\System32\WindowsPowerShell\v1.0', 'C:\Windows\System32\Wbem' | ForEach-Object {
  if ($path -notcontains $_) { "MISSING in machine PATH: $_" } else { "ok: $_" }
}
# কোনোটা MISSING হলে যোগ করুন (তারপর নতুন PowerShell window খুলুন):
# [Environment]::SetEnvironmentVariable('Path', (($path + '<missing folder>') -join ';'), 'Machine')
```

**HTTPS download / test (Windows PowerShell 5.1):** 5.1 নিজে থেকে TLS 1.2 ব্যবহার করে না। তাই প্রতিটা নতুন PowerShell
window এ `Invoke-WebRequest` / `Invoke-RestMethod` দিয়ে HTTPS এ যাওয়ার আগে একবার চালান:

```powershell
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'
```

## B1. Folder

```powershell
'uploads','decisions','logs','backups','secrets' | ForEach-Object { New-Item -ItemType Directory -Force "F:\bbs\$_" }
'app','tools','keys','iis-site' | ForEach-Object { New-Item -ItemType Directory -Force "C:\bbs\$_" }
# secrets আর keys: শুধু SYSTEM আর Administrators
icacls F:\bbs\secrets /inheritance:r /grant:r "SYSTEM:(OI)(CI)F" "Administrators:(OI)(CI)F"
icacls C:\bbs\keys /inheritance:r /grant:r "SYSTEM:(OI)(CI)F" "Administrators:(OI)(CI)F"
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
ssh-keygen -t ed25519 -C "bbs-meeting-server" -f C:\bbs\keys\deploy_key
# passphrase: খালি রাখতে পারেন (ফাইলটা শুধু Administrators পড়তে পারে)
Get-Content C:\bbs\keys\deploy_key.pub
```

GitHub → repository → Settings → Deploy keys → Add key → ওপরের `.pub` লেখা দিন, **Allow write access বন্ধ**।

```powershell
git -c core.sshCommand="ssh -i C:/bbs/keys/deploy_key" clone git@github.com:tusherdd/meeting-MS-bbs.git C:\bbs\app
cd C:\bbs\app
git config core.sshCommand "ssh -i C:/bbs/keys/deploy_key"
git checkout <release tag>
```

## B5. `.env` (production example থেকে, নতুন secret দিয়ে)

`deploy\backend.env.production.example` এ প্রতিটা variable এর নাম আর এক লাইনের ব্যাখ্যা আছে, কোনো আসল মান নেই।

```powershell
cd C:\bbs\app\backend
Copy-Item ..\deploy\backend.env.production.example .env
# প্রতিটা secret এর জন্য আলাদা করে চালান, ফলাফল .env এ বসান (কোথাও save / mail করবেন না):
$b = New-Object byte[] 48; (New-Object Security.Cryptography.RNGCryptoServiceProvider).GetBytes($b); [Convert]::ToBase64String($b)
notepad .env
```

`.env` এ যা বসাবেন (বাকিগুলোর মান ফাইলেই ঠিক করা আছে):

| Variable | মান |
|---|---|
| `NODE_ENV` | `production` |
| `APP_URL`, `FRONTEND_URL`, `CORS_ORIGINS` | `https://meeting.bbs.gov.bd` |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_NAME` | `127.0.0.1` / `5432` / `bbs_meeting` / `bbs_meeting` |
| `DB_PASSWORD` | B3 এর নতুন password — ওপরের secret command দিয়ে বানানো (B3 তে `\password` এ এটাই দিন) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | ওপরের command এর দুটো **আলাদা** নতুন মান |
| `UPLOAD_DIR` | `F:/bbs/uploads` |
| `DECISION_UPLOAD_DIR` | `F:/bbs/decisions` |
| `TRUST_PROXY` | `1` (IIS বা Caddy পেছনে) |
| `MAIL_DRY_RUN` / `SCHEDULER_ENABLED` / `SWAGGER_ENABLED` | `false` / `true` / `false` |
| `SWAGGER_PASSWORD` | শুধু Swagger চালু করলে — secret command দিয়ে বানানো |
| SMTP, `SEED_SUPER_ADMIN_PASSWORD`, `DEFAULT_OFFICER_PASSWORD`, `ANTHROPIC_API_KEY` | README §4.4 অনুযায়ী |

Path এ `/` ব্যবহার করুন (`C:/...`), Windows এ এটা ঠিকমতো চলে। `UPLOAD_DIR` আর `DECISION_UPLOAD_DIR` **পাশাপাশি
দুটো folder** হবে (যেমন `<DataRoot>\uploads` আর `<DataRoot>\decisions`)। একটা কখনো আরেকটার ভেতরে নয়: profile
ছবির folder বাইরে থেকে দেখা যায়, তাই একটা আরেকটার ভেতরে থাকলে API চালুই হয় না।

**SMTP Gmail দিয়ে** (office mail server না থাকলে):

| Variable | মান |
|---|---|
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | `smtp.gmail.com` / `465` / `true` |
| `SMTP_USER` | Gmail address টি |
| `SMTP_PASSWORD` | Google এর **App Password** (account এ 2-Step Verification চালু থাকতে হবে; সাধারণ password চলবে না) |
| `MAIL_FROM` | display name থাকলে **double quote এ**: `MAIL_FROM="BBS Meeting <ঠিকানা>"` (quote ছাড়া `.env` ভুল পড়ে) |

Gmail দিনে মোটামুটি 500 টা mail পাঠাতে দেয়; বেশি লাগলে office SMTP নিন। `MAIL_REDIRECT_TO` খালি আর `E2E_TEST_HOOKS=false`
রাখুন — নইলে API চালু হবে না। কোনো secret খালি, ছোট বা example এর মতো থাকলেও API চালু হবে না (error এ শুধু
variable এর নাম থাকে, মান নয়)। Frontend:

```powershell
Copy-Item C:\bbs\app\deploy\frontend.env.production.example C:\bbs\app\frontend\.env.local
```

## B6. Build → migration → seed → prune

এই ক্রমই কেন (বিস্তারিত ওপরের "Rules"): `npm ci` build আর seed এর dev tool সহ সব install করে → `build` সেই tool
দিয়ে `dist\` বানায় → `migration:run:prod` app চালুর আগে database কে নতুন code এর মতো করে → `seed` এর table আর
`ts-node` লাগে, তাই migration এর পরে, prune এর আগে → `npm prune --omit=dev` সবশেষে dev tool সরিয়ে দেয়।

```powershell
cd C:\bbs\app\backend
npm ci
npx puppeteer browsers install chrome   # PDF এর Chrome → backend\.cache\puppeteer (.puppeteerrc.cjs); নিচের নোট দেখুন
npm run build
Test-Path dist\assets\fonts\NikoshBAN.ttf, dist\assets\tessdata\ben.traineddata.gz   # দুটোই True
npm run migration:run:prod
# officers.csv = ব্যক্তিগত তথ্য: শুধু RDP drive / admin share দিয়ে আনুন, mail বা git এ কখনো নয়
#   → src\database\seeds\data\officers.csv, তারপর:
npm run seed
Remove-Item src\database\seeds\data\officers.csv        # import এর পরে মুছে ফেলুন (আনার জায়গা থেকেও)
npm prune --omit=dev

cd ..\frontend
npm ci
npm run build                   # public\ আর .next\static\ নিজে থেকে .next\standalone\ এ কপি হয়
```

**npm 11.19 বা নতুন version install script চালায় না** (npm ci এর শেষে `install-scripts` warning দেখাবে)। তাই
puppeteer নিজে Chrome নামায় না। প্রতিবার backend এ `npm ci` এর পরে `npx puppeteer browsers install chrome` চালান।
এর internet লাগে, আর B0 এর TLS লাইনটা আগে চালাতে হয়। `argon2` (password hash) এর install script ও চলে না। তাতে
সমস্যা নেই: package এর সাথে আসা prebuilt binary (Windows x64) ব্যবহার হয়, কিছু compile করতে হয় না।
OCR এর ভাষা ফাইল code এর সাথেই আছে (`backend\assets\tessdata`), কিছু install লাগে না।

## B7. Windows Service (NSSM)

NSSM 2.24 (nssm.cc) নামিয়ে তার `win64\nssm.exe` টা `C:\bbs\tools\nssm.exe` এ রাখুন। তারপর:

```powershell
cd C:\bbs\app\deploy\windows
.\install-services.ps1 -NssmPath C:\bbs\tools\nssm.exe
```

Script যা করে: `bbsmeeting` নামে local account (Administrator নয়) বানায় — **নতুন শক্ত password** চাইবে;
`bbs-meeting-api` আর `bbs-meeting-web` service বানায় (automatic start, crash হলে ৫ সেকেন্ড পরে আবার চালু,
log `F:\bbs\logs` এ, 10 MB এ নতুন ফাইল); account কে শুধু দরকারি folder এর অনুমতি দেয়;
`backend\.env` শুধু SYSTEM, Administrators আর `bbsmeeting` পড়তে পারে। সরাতে: `.\uninstall-services.ps1`।

v1.23 থেকে script আরও তিনটা কাজ করে:
- **আবার চালালে** (account আগে থেকেই আছে) account এর password এখন টাইপ করা password এ বদলে দেয়। Service আর account
  এর password তাই সবসময় একই থাকে, আর start এর সময় "logon failure" হয় না।
- Web service কে `BACKEND_URL=http://127.0.0.1:4000` দেয়, যাতে frontend `/api/v1` backend এ পাঠাতে পারে।
- `frontend\.next\standalone\.next\cache` folder বানায় আর `bbsmeeting` কে এতে Modify অনুমতি দেয়। Next.js এখানে
  লেখে; বাকি code শুধু পড়া যায়।

## B8. Reverse proxy — দুটোর একটা বেছে নিন

**বিকল্প ১: IIS**

```powershell
Install-WindowsFeature Web-Server, Web-Mgmt-Console
# Microsoft থেকে "URL Rewrite 2.1" আর "Application Request Routing 3.0" install করুন
New-Item -ItemType Directory -Force C:\bbs\iis-site
Copy-Item C:\bbs\app\deploy\windows\web.config.example C:\bbs\iis-site\web.config
```

তারপর `web.config.example` এর ওপরের দুটো `appcmd` লাইন একবার চালান (proxy চালু, Host header, 180 সেকেন্ড
timeout, X-Forwarded-Proto)। IIS Manager এ site `C:\bbs\iis-site`, binding http 80 আর https 443
(office এর certificate)। Default Web Site বন্ধ করুন। Upload সীমা 6 MB ফাইলেই দেওয়া আছে।

**বিকল্প ২: Caddy (automatic HTTPS)**

```powershell
New-Item -ItemType Directory -Force C:\caddy
# caddyserver.com থেকে Windows amd64 এর caddy.exe → C:\caddy\caddy.exe
Copy-Item C:\bbs\app\deploy\windows\Caddyfile.example C:\caddy\Caddyfile
C:\caddy\caddy.exe validate --config C:\caddy\Caddyfile
$nssm = 'C:\bbs\tools\nssm.exe'
& $nssm install caddy C:\caddy\caddy.exe run --config C:\caddy\Caddyfile
& $nssm set caddy AppDirectory C:\caddy
& $nssm set caddy ObjectName "NT AUTHORITY\LocalService"
& $nssm set caddy AppStdout F:\bbs\logs\caddy.out.log
& $nssm set caddy AppStderr F:\bbs\logs\caddy.err.log
icacls C:\caddy /grant "LocalService:(OI)(CI)RX"
& $nssm start caddy
```

Automatic HTTPS এর জন্য domain এর public DNS আর internet থেকে 80/443 খোলা লাগে; শুধু office network হলে
Caddyfile এর মন্তব্য অনুযায়ী office certificate দিন। Upload সীমা (6 MB) আর notice-extract এর 180 সেকেন্ড Caddyfile এ আছে।

**Test phase, domain ছাড়া (IIS, `https://<IP>:8443`, v1.23):** domain আর certificate আসার আগে server এর IP
দিয়েই HTTPS এ test করা যায়। নিচে `<IP>` এর জায়গায় server এর আসল IP দিন (এখনকার server: site `bbs-meeting`,
`192.168.218.197:8443`)।

```powershell
# 1. IIS + "URL Rewrite 2.1" + "Application Request Routing 3.0" (বিকল্প ১ এর মতো), web.config.example কপি করুন
#    আর তার ওপরের দুটো appcmd লাইন চালান: proxy চালু, 180 s timeout, X-Forwarded-Proto।
#    এতে rule আছে: /api আর /uploads → 127.0.0.1:4000, বাকি সব → 127.0.0.1:3000, upload সীমা 6 MB।
# 2. IP এর জন্য self-signed certificate (Subject Alternative Name এ IP)
$ip   = '<IP>'
$cert = New-SelfSignedCertificate -Subject "CN=$ip" -TextExtension @("2.5.29.17={text}IPAddress=$ip") `
          -CertStoreLocation Cert:\LocalMachine\My -KeyExportPolicy Exportable -NotAfter (Get-Date).AddYears(1)
# 3. Site + https binding 8443
Import-Module WebAdministration
New-Website -Name bbs-meeting -PhysicalPath C:\bbs\iis-site -IPAddress $ip -Port 8443 -Ssl
(Get-WebBinding -Name bbs-meeting -Protocol https -Port 8443).AddSslCertificate($cert.Thumbprint, 'my')
# 4. Firewall: 8443 শুধু office network থেকে
New-NetFirewallRule -DisplayName 'BBS Meeting test 8443' -Direction Inbound -Protocol TCP -LocalPort 8443 `
  -RemoteAddress 10.10.0.0/16 -Action Allow
# 5. Test PC গুলো যাতে certificate বিশ্বাস করে: শুধু public অংশ (.cer) export করে প্রতিটা test PC তে
#    "Trusted Root Certification Authorities" এ import করুন (private key কখনো export নয়)।
Export-Certificate -Cert $cert -FilePath F:\bbs\secrets\test-ip.cer
```

Test phase এ `backend\.env` এর `APP_URL`, `FRONTEND_URL`, `CORS_ORIGINS` হবে `https://<IP>:8443`। তারপর
`Restart-Service bbs-meeting-api`। PowerShell 5.1 থেকে পরীক্ষা: আগে B0 এর TLS লাইন, তারপর
`Invoke-RestMethod https://<IP>:8443/api/v1/health` (certificate trust করা থাকলে)। Domain আসার পরে site এর binding
443 + office certificate করুন, `.env` এর URL গুলো domain এ বদলান, 8443 binding আর firewall rule মুছে দিন।

## B9. Firewall

```powershell
cd C:\bbs\app\deploy\windows
.\firewall.ps1 -OfficeNetwork 10.10.0.0/16      # office network এর আসল range দিন
```

শুধু 80/443 খোলা; RDP (3389) শুধু office network থেকে; 3000, 4000, 5432 বাইরে থেকে বন্ধ।
PostgreSQL কখনো public নয় (B3: শুধু localhost)।

## B10. Smoke check

```powershell
Get-Service bbs-meeting-api, bbs-meeting-web           # দুটোই Running
$h = Invoke-RestMethod http://127.0.0.1:4000/api/v1/health
$h.status; $h.database.status                          # ok, up  (DB বন্ধ থাকলে 503)
Get-Content F:\bbs\logs\bbs-meeting-api.err.log -Tail 20
```

অন্য একটা office কম্পিউটারের browser থেকে `https://meeting.bbs.gov.bd`: Login → একটা সভা খুলুন → নোটিশ upload
(PDF) → "নোটিশ থেকে পূরণ করুন" → একটা রিপোর্ট PDF দেখুন → profile photo বদলান।
প্রথম Login এর নিয়ম README §4.9।

## B11. নতুন version এ update (Update to a new version)

Windows চলমান program এর ফাইল আটকে রাখে, তাই **আগে service বন্ধ** করুন। ক্রম: service বন্ধ → git fetch →
tag checkout → npm ci → build → `migration:run:prod` → prune → service চালু → health check।

```powershell
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'     # B0: PowerShell 5.1 এ HTTPS download এর জন্য
# 0. আগে backup (B13 এর script একবার হাতে)
C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\bbs\app\deploy\windows\backup.ps1
# 1. Service বন্ধ
Stop-Service bbs-meeting-web, bbs-meeting-api
# 2. Code
cd C:\bbs\app
git fetch --tags
git checkout <new tag>
# 3. Backend
cd backend
npm ci
npx puppeteer browsers install chrome     # npm 11.19+ install script চালায় না (B6)
npm run build
npm run migration:run:prod
npm prune --omit=dev
# 4. Frontend
cd ..\frontend
npm ci
npm run build
# 5. চালু + health check
Start-Service bbs-meeting-api, bbs-meeting-web
Start-Sleep -Seconds 10
$h = Invoke-RestMethod http://127.0.0.1:4000/api/v1/health
$h.status; $h.database.status                              # ok, up
Get-Service bbs-meeting-api, bbs-meeting-web               # দুটোই Running
```

একটা একটা করে চালান; কোনোটায় `ERR!` / error এলে **থামুন**, পরেরটা চালাবেন না (PowerShell 5.1 এ `&&` নেই,
আর `;` ভুলের পরেও চালিয়ে যায়)। Release note এ নতুন `.env` variable থাকলে `backend\.env` এ যোগ করুন।
`npm run build` এর পরে `frontend\.next\standalone\.next\cache` নতুন করে তৈরি হয়। তাই
`deploy\windows\install-services.ps1` আবার চালান (একই password দিন) অথবা হাতে অনুমতি দিন:
`icacls C:\bbs\app\frontend\.next\standalone\.next\cache /grant "bbsmeeting:(OI)(CI)M"`।
তারপর B10 এর browser check।

## B12. Rollback (নতুন version এ সমস্যা হলে)

```powershell
cd C:\bbs\app
git checkout <previous tag>
Stop-Service bbs-meeting-web, bbs-meeting-api
cd backend
npm ci
npx puppeteer browsers install chrome     # npm 11.19+ (B6)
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

## B13. Backup (প্রতিদিন: database 14 দিন, ফাইলের mirror)

Database এর password script এ থাকে না; থাকে একটা সুরক্ষিত ফাইলে:

```powershell
notepad F:\bbs\secrets\pgpass.conf
# একটা লাইন:  127.0.0.1:5432:bbs_meeting:bbs_meeting:<B3 এর DB password>
```

প্রতিদিন রাত 2:30 এ SYSTEM হিসেবে চালানো (Task Scheduler):

```powershell
# powershell.exe এর পুরো path দিন: SYSTEM account এর PATH এ এটা নাও থাকতে পারে
$action  = New-ScheduledTaskAction -Execute 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\bbs\app\deploy\windows\backup.ps1'
$trigger = New-ScheduledTaskTrigger -Daily -At 2:30am
$setting = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName 'BBS Meeting backup' -Action $action -Trigger $trigger -Settings $setting -User 'SYSTEM' -RunLevel Highest
Start-ScheduledTask -TaskName 'BBS Meeting backup'
Get-Content F:\bbs\backups\backup.log -Tail 3      # "OK  dump … files copied …" দেখা উচিত
```

ফল (v1.23):
- `F:\bbs\backups\bbs_meeting-YYYY-MM-DD.dump` (pg_dump custom format), 14 দিন রাখা হয় (`-KeepDays`)।
- **একটাই** ফাইলের mirror `F:\bbs\backups\files\uploads` আর `files\decisions`: প্রতি রাতে robocopy শুধু নতুন বা
  বদলানো ফাইল কপি করে (আর রোজ পুরো zip হয় না)।
- Server থেকে যে ফাইল চলে গেছে (যেমন storage limit এ মুছে ফেলা, SPEC.md §6.14) সেটা mirror থেকে
  `files\_deleted\<যেদিন গেছে>\` এ সরানো হয় আর 30 দিন (`-KeepDeletedDays`) পরে মুছে যায়। নিয়মটা script এর শুরুতে লেখা।
- `backup.log` এ প্রতি run এ একটা লাইন: copied, moved to _deleted, kept-deleted, purged আর dump এর size; কোনো ভুল হলে
  `ERROR …` আর exit code 1।
- আগের version এর `uploads-YYYY-MM-DD.zip` গুলো 14 দিন পরে নিজে থেকেই মুছে যায়।
- প্রতি run এ script টা `backups` folder এর অধিকার শুধু SYSTEM আর Administrators এ রাখে (dump এ ব্যক্তিগত তথ্য আছে;
  Linux এর `chmod 700` এর মতো)। Dump আগে `.tmp` নামে লেখা হয়, ভুল হলে মুছে ফেলা হয়।

`backups` folder নিয়মিত অন্য disk / অন্য কম্পিউটারে কপি করুন।
Restore আর তিন মাসে একবার restore test: `deploy/restore.md`।

## B14. নতুন APK প্রকাশ (Publishing a new APK, v1.25)

Android অ্যাপ (`mobile/`) সার্ভার থেকেই নামানো যায়: `https://<server>/app` পাতা ("মোবাইল অ্যাপ") আর
`GET /api/v1/app/android.apk`। অ্যাপ নিজেও `GET /api/v1/app/android-version` দেখে নতুন সংস্করণের কথা জানায়।
`ANDROID_APP_VERSION_CODE` খালি থাকলে বা APK ফাইল না থাকলে দুটোই 404 দেয় ("অ্যাপ এখনো প্রকাশ হয়নি")।
IIS / Caddy তে কিছু বদলাতে হয় না (`/api` আগে থেকেই backend এ যায়)।

**১. Mac এ (প্রতিবার):** `mobile/pubspec.yaml` এ `version: <versionName>+<versionCode>` বাড়ান — versionCode
**সবসময় আগের চেয়ে বড়** হতে হবে। তারপর `mobile/README.md` অনুযায়ী আসল key দিয়ে build:

```sh
cd mobile && flutter build apk --release --target-platform android-arm64
# ফাইল: mobile/build/app/outputs/flutter-apk/app-release.apk (প্রায় ২৭ MB, ৬৪-বিট ARM ফোন — প্রায় সব ফোন)
# পুরোনো ৩২-বিট ফোনও লাগলে: flutter build apk --release (universal, প্রায় ৭২ MB)
```

Build এ "signed with the DEBUG key" WARNING এলে সেই APK প্রকাশ করবেন না। প্রতিটা প্রকাশিত APK Mac এ আলাদা
folder এ রেখে দিন (সার্ভারের backup এ APK নেই; আবার build করা যায়, কিন্তু একই key লাগবে)।

**২. সার্ভারে:** `app-release.apk` RDP drive দিয়ে সার্ভারে আনুন, তারপর Administrator PowerShell এ একটা script:

```powershell
cd C:\bbs\app\deploy\windows
.\publish-apk.ps1 -ApkPath C:\Users\<admin>\Desktop\app-release.apk -VersionCode 2 -VersionName 1.0.1 `
                  -Notes "Short release notes"
# পুরোনো সব অ্যাপকে update বাধ্য করতে (build 2 এর নিচে "পরে" বোতাম থাকবে না):  -MinVersionCode 2
```

Script যা করে (কোনো check ব্যর্থ হলে কিছুই বদলায় না):
1. APK আর version যাচাই: ফাইলটা সত্যিই APK, `VersionCode` এখন প্রকাশিত সংখ্যার চেয়ে বড়, `MinVersionCode` ≤ `VersionCode`।
2. `F:\bbs\app-downloads` না থাকলে তৈরি করে, `bbsmeeting` service account কে শুধু **পড়ার** অনুমতি দেয়।
3. APK টা সেখানে `bbs-meeting.apk` নামে রাখে (আগেরটা `bbs-meeting.previous.apk` হয়ে থাকে) আর SHA-256 দেখায়।
4. `.env` এর backup নিয়ে `backend\.env` এ `APP_DOWNLOADS_DIR`, `ANDROID_APP_VERSION_CODE`, `ANDROID_APP_VERSION_NAME`,
   `ANDROID_APP_MIN_VERSION_CODE`, `ANDROID_APP_NOTES` বসায় (বাকি লাইন যেমন ছিল তেমন, UTF-8 BOM ছাড়া)।
5. `bbs-meeting-api` restart করে `http://127.0.0.1:4000/api/v1/app/android-version` এ নতুন versionCode দেখে।

সার্ভারের layout (v1.25): app `C:\bbs\app` (`.env` = `C:\bbs\app\backend\.env`), tools `C:\bbs\tools`, data
`F:\bbs\uploads`, `F:\bbs\decisions`, `F:\bbs\logs`, `F:\bbs\backups`, `F:\bbs\secrets`, APK `F:\bbs\app-downloads`।
`.env` বদলানোর আগে script তার একটা copy রাখে: `F:\bbs\secrets\backend.env.before-apk-<সময়>` (এতে secret আছে, অন্য কোথাও
copy করবেন না)। `C:\bbs\app\backend\.env` না পেলে script থেমে যায়। অন্য folder / service নাম হলে: `-AppDir`, `-SecretsDir`,
`-LogDir`, `-DownloadsDir`, `-ServiceUser`, `-ServiceName`।

**৩. যাচাই:** Android ফোনের browser এ `https://<server>/app` খুলুন: সংস্করণ আর ফাইলের আকার দেখা যাবে, "অ্যাপ ডাউনলোড
করুন" চাপলে APK নামবে। আগের অ্যাপ খোলা থাকলে পরের বার খোলার সময় (বা ৬ ঘণ্টা পর) "নতুন সংস্করণ এসেছে" দেখাবে।

- **Rollback:** Android কম versionCode এর APK পুরোনোর ওপর install করে না। সমস্যা হলে আগের code থেকে **নতুন বড়
  versionCode** দিয়ে build করে আবার প্রকাশ করুন।
- **Self-signed certificate বদলালে** তার আগে নতুন pin দিয়ে নতুন APK প্রকাশ করুন (`mobile/README.md`), নইলে অ্যাপ
  সংযোগ করবে না।

## B15. পুশ বিজ্ঞপ্তি (Push notifications, v1.26)

অ্যাপ ব্যবহারকারী officer রা bell / email এর সাথে ফোনেও বিজ্ঞপ্তি পান: সভার আমন্ত্রণ, সময় / স্থান পরিবর্তন, বাতিল,
তালিকা থেকে বাদ, সভাপতি, কনকারেন্ট সভা, কার্যবিবরণী আপলোড, change request, storage সতর্কতা — আর সভার আগের reminder
(২৪ ঘণ্টা আগে ও ১ ঘণ্টার মধ্যে; bell + push, email নয়)। অতিথিরা push পান না। পুশ বন্ধ থাকলেও বাকি সব আগের মতো চলে।

**দরকার:** সার্ভার থেকে বাইরে HTTPS (port 443) — `fcm.googleapis.com` আর `oauth2.googleapis.com`। Firewall / proxy তে
এই দুটো খোলা না থাকলে push যাবে না (script টা পরীক্ষা করে সতর্ক করে)।

**১. Firebase console এ (একবার):** Project settings → Service accounts → "Generate new private key"। একটা JSON
ফাইল নামবে (`…-firebase-adminsdk-….json`)। এটা **secret**: email / chat / git এ দেবেন না। (`google-services.json`
অ্যাপের ফাইল, সার্ভারে লাগে না।)

**২. সার্ভারে:** JSON টা RDP drive দিয়ে আনুন, তারপর Administrator PowerShell এ:

```powershell
cd C:\bbs\app\deploy\windows
.\enable-push.ps1 -JsonPath C:\Users\<admin>\Desktop\<downloaded-key>.json
# তারপর Desktop এর ফাইলটা মুছে দিন (Recycle Bin খালি করুন)
```

Script যা করে (কোনো check ব্যর্থ হলে কিছুই বদলায় না):
1. ফাইলটা সত্যিই service-account key কিনা দেখে (ভেতরের কিছু দেখায় না, শুধু project id)।
2. `F:\bbs\secrets\firebase-admin.json` এ copy করে অনুমতি দেয়: SYSTEM ও Administrators পুরো, `bbsmeeting` শুধু **পড়া**।
3. `.env` এর backup (`F:\bbs\secrets\backend.env.before-push-<সময়>`) নিয়ে `C:\bbs\app\backend\.env` এ বসায়
   `FIREBASE_SERVICE_ACCOUNT_FILE=F:/bbs/secrets/firebase-admin.json` (UTF-8 BOM ছাড়া)।
4. `fcm.googleapis.com` ও `oauth2.googleapis.com` এ port 443 খোলা কিনা দেখে (না হলে শুধু সতর্কবার্তা)।
5. `bbs-meeting-api` restart করে `GET /api/v1/health` দেখে: `"push": "enabled"` হলে সবুজ **ENABLED**।

**৩. যাচাই:** ফোনে অ্যাপ খুলে লগইন করুন → উপরের profile icon → "পরীক্ষামূলক বিজ্ঞপ্তি পাঠান"। কয়েক সেকেন্ডে ফোনে
"পরীক্ষামূলক বিজ্ঞপ্তি" আসবে। "কোনো ফোন নিবন্ধিত নেই" এলে অ্যাপ থেকে logout করে আবার লগইন করুন।

- **DISABLED দেখালে:** log এ (`F:\bbs\logs\bbs-meeting-api*.log`) "Push notifications disabled: …" লাইনটা কারণ বলে
  (যেমন `cannot be read (EACCES)` = অনুমতি, `is not valid JSON` = ভুল ফাইল)। ফাইলের ভেতরের কিছু log এ লেখা হয় না।
- **Key বদলানো / বাতিল:** Firebase console এ নতুন key বানিয়ে আবার `enable-push.ps1` চালান, তারপর পুরোনো key টা console
  থেকে delete করুন। পুশ বন্ধ করতে: `.env` এ `FIREBASE_SERVICE_ACCOUNT_FILE=` খালি করে service restart।
- Backup (B13) এ `F:\bbs\secrets` নেই; key হারালে console থেকে নতুন key বানালেই হয়।
