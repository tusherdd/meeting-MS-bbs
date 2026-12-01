# Backup থেকে Restore (v1.23)

Backup দুই ভাগে থাকে:
- **Database dump:** `bbs_meeting-YYYY-MM-DD.dump` (`pg_dump -Fc`), 14 দিনের।
- **ফাইলের mirror:** একটাই folder `files` (v1.23)। এতে আছে `files/uploads` (profile ছবি) আর `files/decisions`
  (নোটিশ, সংযুক্তি, কার্যবিবরণী)। প্রতি রাতে এখানে শুধু নতুন বা বদলানো ফাইল কপি হয়, তাই এটা সবসময় **শেষ রাতের** অবস্থা।
  Server থেকে যে ফাইল চলে গেছে, সেটা `files/_deleted/<যেদিন গেছে>/uploads|decisions/...` এ 30 দিন থাকে।

কোন dump নেবেন:
- **শেষ রাতের dump** (সাধারণ ক্ষেত্রে): শুধু `files/uploads` আর `files/decisions` ফেরত কপি করুন।
- **পুরনো dump** (যেমন 5 দিন আগের): ওই দিনের পরে যে ফাইলগুলো মুছেছে, সেগুলোর দরকার হবে। তাই ওই dump এর তারিখের
  **পরের** প্রতিটা `files/_deleted/<তারিখ>` folder ও ফেরত কপি করুন (নিচে ধাপ 3b)।
  পুরনো dump এর পরে আপলোড হওয়া ফাইলগুলো mirror এ থাকবে, কিন্তু database এ তাদের সারি থাকবে না। এতে ক্ষতি নেই।

নিয়ম:
- পুরনো database মুছবেন না, আগে নাম বদলে রাখুন (`bbs_meeting_old`)। সব ঠিক থাকলে পরে মুছবেন।
- Restore এর আগে আজকের একটা backup নিন (backup script একবার হাতে চালান)।
- Restore এর সময় backup script চালাবেন না (Task Scheduler / cron বন্ধ রাখুন বা রাত 2:30 এড়িয়ে চলুন)।
- Password কোথাও লিখবেন না; `postgres` superuser এর password চাইলে টাইপ করুন।
- v1.23 এর আগের backup (`uploads-YYYY-MM-DD.zip` / `.tar.gz`) থাকলে সেগুলো আগের মতোই খুলে ফেরত দেওয়া যায়।

## Windows Server (PowerShell, Administrator)

```powershell
$pg   = 'C:\Program Files\PostgreSQL\17\bin'
$bk   = 'C:\bbs-meeting\backups'
$day  = '2026-11-28'                          # যে দিনের dump
$data = 'C:\bbs-meeting'

# 1. App বন্ধ
Stop-Service bbs-meeting-web, bbs-meeting-api

# 2. Database: পুরনোটা সরিয়ে রাখুন, নতুন খালি database বানিয়ে restore
& "$pg\psql.exe" -h 127.0.0.1 -U postgres -c "ALTER DATABASE bbs_meeting RENAME TO bbs_meeting_old;"
& "$pg\createdb.exe" -h 127.0.0.1 -U postgres -O bbs_meeting bbs_meeting
& "$pg\pg_restore.exe" -h 127.0.0.1 -U postgres -d bbs_meeting --no-owner --role=bbs_meeting "$bk\bbs_meeting-$day.dump"

# 3a. Files: পুরনো folder সরিয়ে রাখুন, mirror ফেরত কপি করুন
Rename-Item "$data\uploads"   "uploads.old-$day"
Rename-Item "$data\decisions" "decisions.old-$day"
robocopy "$bk\files\uploads"   "$data\uploads"   /E /COPY:DAT /R:2 /W:5
robocopy "$bk\files\decisions" "$data\decisions" /E /COPY:DAT /R:2 /W:5

# 3b. শুধু পুরনো dump হলে: dump এর তারিখের পরে মুছে যাওয়া ফাইলগুলোও ফেরত
Get-ChildItem "$bk\files\_deleted" -Directory | Where-Object { $_.Name -gt $day } | ForEach-Object {
  foreach ($name in 'uploads', 'decisions') {
    if (Test-Path "$($_.FullName)\$name") { robocopy "$($_.FullName)\$name" "$data\$name" /E /COPY:DAT /R:2 /W:5 }
  }
}

icacls "$data\uploads"   /grant "bbsmeeting:(OI)(CI)M"
icacls "$data\decisions" /grant "bbsmeeting:(OI)(CI)M"

# 4. App চালু + পরীক্ষা
Start-Service bbs-meeting-api, bbs-meeting-web
Invoke-RestMethod http://127.0.0.1:4000/api/v1/health      # status = ok
```

robocopy এর exit code 0–7 মানে ঠিক আছে, 8 বা বেশি মানে ভুল।

তারপর browser এ Login করুন, একটা সভা আর তার নোটিশ খুলুন, একটা রিপোর্ট PDF দেখুন।
সব ঠিক থাকলে কয়েক দিন পরে `& "$pg\dropdb.exe" -h 127.0.0.1 -U postgres bbs_meeting_old` চালান আর `*.old-*` folder মুছুন।

ফেরত যেতে হলে (restore ভুল হলে):
1. App বন্ধ করুন।
2. নতুন `bbs_meeting` মুছে `bbs_meeting_old` এর নাম আবার `bbs_meeting` করুন।
3. `.old-*` folder গুলোর নাম আগের মতো করুন।
4. App চালু করুন।

## Ubuntu (bash)

```bash
DAY=2026-11-28; BK=/var/backups/bbs-meeting; DATA=/opt/bbs-meeting
sudo systemctl stop bbs-meeting-web bbs-meeting-api

sudo -u postgres psql -c "ALTER DATABASE bbs_meeting RENAME TO bbs_meeting_old;"
sudo -u postgres createdb -O bbs_meeting bbs_meeting
sudo -u postgres pg_restore -d bbs_meeting --no-owner --role=bbs_meeting "$BK/bbs_meeting-$DAY.dump"

cd "$DATA"
sudo mv uploads "uploads.old-$DAY" && sudo mv decisions "decisions.old-$DAY"
sudo rsync -a "$BK/files/uploads/" "$DATA/uploads/"
sudo rsync -a "$BK/files/decisions/" "$DATA/decisions/"
# শুধু পুরনো dump হলে: dump এর তারিখের পরে মুছে যাওয়া ফাইলগুলোও ফেরত
for dir in "$BK"/files/_deleted/*/; do
  d="$(basename "$dir")"
  if [[ "$d" > "$DAY" ]]; then
    for name in uploads decisions; do
      [ -d "$dir$name" ] && sudo rsync -a "$dir$name/" "$DATA/$name/"
    done
  fi
done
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

ফাইলের mirror এর test: `files\decisions` থেকে যেকোনো একটা নোটিশ ফাইল খুলে দেখুন (PDF বা ছবি ঠিকমতো খোলে কিনা)।
