# Backup থেকে Restore (v1.22.1)

Backup দুই ভাগে থাকে: database dump (`bbs_meeting-YYYY-MM-DD.dump`, `pg_dump -Fc`) আর upload folder
(`uploads` + `decisions`; Windows এ `uploads-YYYY-MM-DD.zip`, Ubuntu তে `uploads-YYYY-MM-DD.tar.gz`)।
একই দিনের দুটো ফাইল একসাথে restore করুন।

নিয়ম:
- পুরনো database মুছবেন না, আগে নাম বদলে রাখুন (`bbs_meeting_old`)। সব ঠিক থাকলে পরে মুছবেন।
- Restore এর আগে আজকের একটা backup নিন (backup script একবার হাতে চালান)।
- Password কোথাও লিখবেন না; `postgres` superuser এর password চাইলে টাইপ করুন।

## Windows Server (PowerShell, Administrator)

```powershell
$pg   = 'C:\Program Files\PostgreSQL\17\bin'
$bk   = 'C:\bbs-meeting\backups'
$day  = '2026-11-28'                          # যে দিনের backup
$data = 'C:\bbs-meeting'

# 1. App বন্ধ
Stop-Service bbs-meeting-web, bbs-meeting-api

# 2. Database: পুরনোটা সরিয়ে রাখুন, নতুন খালি database বানিয়ে restore
& "$pg\psql.exe" -h 127.0.0.1 -U postgres -c "ALTER DATABASE bbs_meeting RENAME TO bbs_meeting_old;"
& "$pg\createdb.exe" -h 127.0.0.1 -U postgres -O bbs_meeting bbs_meeting
& "$pg\pg_restore.exe" -h 127.0.0.1 -U postgres -d bbs_meeting --no-owner --role=bbs_meeting "$bk\bbs_meeting-$day.dump"

# 3. Files: পুরনো folder সরিয়ে রাখুন, zip খুলুন (zip এর ভেতরে uploads\ আর decisions\)
Rename-Item "$data\uploads"   "uploads.old-$day"
Rename-Item "$data\decisions" "decisions.old-$day"
Expand-Archive "$bk\uploads-$day.zip" -DestinationPath $data
icacls "$data\uploads"   /grant "bbsmeeting:(OI)(CI)M"
icacls "$data\decisions" /grant "bbsmeeting:(OI)(CI)M"

# 4. App চালু + পরীক্ষা
Start-Service bbs-meeting-api, bbs-meeting-web
Invoke-RestMethod http://127.0.0.1:4000/api/v1/health      # status = ok
```

তারপর browser এ Login করুন, একটা সভা আর তার নোটিশ খুলুন, একটা রিপোর্ট PDF দেখুন।
সব ঠিক থাকলে কয়েক দিন পরে: `& "$pg\dropdb.exe" -h 127.0.0.1 -U postgres bbs_meeting_old` আর `*.old-*` folder মুছুন।

ফেরত যেতে হলে (restore ভুল হলে): app বন্ধ → নতুন `bbs_meeting` মুছে `bbs_meeting_old` এর নাম আবার
`bbs_meeting` করুন → `.old-*` folder এর নাম আগের মতো করুন → app চালু।

## Ubuntu (bash)

```bash
DAY=2026-11-28; BK=/var/backups/bbs-meeting
sudo systemctl stop bbs-meeting-web bbs-meeting-api

sudo -u postgres psql -c "ALTER DATABASE bbs_meeting RENAME TO bbs_meeting_old;"
sudo -u postgres createdb -O bbs_meeting bbs_meeting
sudo -u postgres pg_restore -d bbs_meeting --no-owner --role=bbs_meeting "$BK/bbs_meeting-$DAY.dump"

cd /opt/bbs-meeting
sudo mv uploads "uploads.old-$DAY" && sudo mv decisions "decisions.old-$DAY"
sudo tar -xzf "$BK/uploads-$DAY.tar.gz" -C /opt/bbs-meeting
sudo chown -R bbsmeeting:bbsmeeting uploads decisions && sudo chmod 700 decisions

sudo systemctl start bbs-meeting-api bbs-meeting-web
curl -s http://127.0.0.1:4000/api/v1/health
```

## Restore test (প্রতি তিন মাসে একবার)

আসল database না ছুঁয়ে একটা আলাদা database এ restore করে দেখুন backup ঠিক আছে কিনা:

```powershell
& "$pg\createdb.exe" -h 127.0.0.1 -U postgres bbs_meeting_restore_test
& "$pg\pg_restore.exe" -h 127.0.0.1 -U postgres -d bbs_meeting_restore_test --no-owner "$bk\bbs_meeting-$day.dump"
& "$pg\psql.exe" -h 127.0.0.1 -U postgres -d bbs_meeting_restore_test -c "SELECT count(*) FROM meetings;"
& "$pg\dropdb.exe" -h 127.0.0.1 -U postgres bbs_meeting_restore_test
```

Ubuntu তে একই কাজ: `sudo -u postgres createdb bbs_meeting_restore_test` → `pg_restore` → `psql -c` → `dropdb`।
