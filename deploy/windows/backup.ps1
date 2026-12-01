<#
.SYNOPSIS
  Daily backup of BBS Meeting on Windows (v1.23): database dump (KeepDays) + ONE file mirror that copies only
  new or changed files; files that disappeared from the server stay KeepDeletedDays.

.DESCRIPTION
  1. Database: pg_dump custom format (-Fc) -> <BackupDir>\bbs_meeting-YYYY-MM-DD.dump; dumps older than -KeepDays
     (default 14) are deleted.
  2. Files: one mirror folder <BackupDir>\files with the two upload folders:
        <BackupDir>\files\uploads     <- <DataRoot>\uploads    (profile photos)
        <BackupDir>\files\decisions   <- <DataRoot>\decisions  (DECISION_UPLOAD_DIR: notices, attachments, minutes)
        <BackupDir>\files\_deleted\YYYY-MM-DD\uploads|decisions\...   files that disappeared on that day
     How "kept after deletion" works (no database, no list file - the folder name is the only state):
       a. every file in the mirror that no longer exists in the source (e.g. removed by the storage limit,
          SPEC.md §6.14, or deleted by a user) is MOVED to files\_deleted\<today>\ with its relative path;
       b. robocopy then copies only new or changed files from the source (/E /XX: never deletes anything);
       c. every files\_deleted\<date> folder older than -KeepDeletedDays (default 30) is removed.
     So a removed file stays in the backup for KeepDeletedDays after the night it disappeared, then it is purged.
     A file that comes back is simply copied again. The live mirror (uploads, decisions) is always an exact copy
     of the source as of the last run.
  3. Old full zips of earlier versions (uploads-YYYY-MM-DD.zip) are deleted after -KeepDays too.
  4. One line per run in <BackupDir>\backup.log with the counts (copied, moved to _deleted, kept-deleted in total,
     purged) and the dump size; exit code 1 on any error (Task Scheduler shows it).

  Safety: when a source folder is missing (wrong DataRoot, disk not mounted) the run STOPS with an error before
  anything is moved, so an empty source never empties the mirror.

  The database password is NEVER in this script or in the task: pg_dump reads it from the file in
  PGPASSFILE (default <DataRoot>\secrets\pgpass.conf, one line  127.0.0.1:5432:bbs_meeting:<db user>:<password>),
  which only SYSTEM and Administrators may read (DEPLOY.md Part B, backups).

  Restore: deploy/restore.md. Copy <BackupDir> to a second machine / disk regularly.

.EXAMPLE
  # by hand (elevated PowerShell)
  C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\bbs-meeting\app\deploy\windows\backup.ps1

.EXAMPLE
  # schedule daily at 02:30 as SYSTEM (elevated PowerShell, once). Full path of powershell.exe: the SYSTEM
  # account's PATH may not contain it.
  $action  = New-ScheduledTaskAction -Execute 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\bbs-meeting\app\deploy\windows\backup.ps1'
  $trigger = New-ScheduledTaskTrigger -Daily -At 2:30am
  $setting = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
  Register-ScheduledTask -TaskName 'BBS Meeting backup' -Action $action -Trigger $trigger -Settings $setting -User 'SYSTEM' -RunLevel Highest
  Start-ScheduledTask -TaskName 'BBS Meeting backup'      # test once, then check backup.log
#>
[CmdletBinding()]
param(
  [string] $BackupDir = 'C:\bbs-meeting\backups',
  [string] $DataRoot = 'C:\bbs-meeting',
  [string] $DbName = 'bbs_meeting',
  [string] $DbUser = 'bbs_meeting',
  [string] $DbHost = '127.0.0.1',
  [int]    $DbPort = 5432,
  [string] $PgBin = 'C:\Program Files\PostgreSQL\17\bin',
  [string] $PgPassFile = '',
  [int]    $KeepDays = 14,
  [int]    $KeepDeletedDays = 30
)

$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$log = Join-Path $BackupDir 'backup.log'
$stamp = Get-Date -Format 'yyyy-MM-dd'
$robocopy = Join-Path $env:SystemRoot 'System32\robocopy.exe'
function Write-Log([string] $text) {
  Add-Content -Path $log -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $text)
}

# Relative paths of all files below $root (empty list when the folder does not exist).
function Get-RelativeFiles([string] $root) {
  if (-not (Test-Path -LiteralPath $root)) { return @() }
  $full = (Resolve-Path -LiteralPath $root).ProviderPath.TrimEnd('\') + '\'
  Get-ChildItem -LiteralPath $root -Recurse -File -Force | ForEach-Object { $_.FullName.Substring($full.Length) }
}

try {
  if (-not $PgPassFile) { $PgPassFile = Join-Path $DataRoot 'secrets\pgpass.conf' }
  if (-not (Test-Path $PgPassFile)) { throw "pgpass file missing: $PgPassFile" }
  $env:PGPASSFILE = $PgPassFile

  # Only SYSTEM and Administrators may read the backups (the dumps hold personal data and password hashes; same
  # as chmod 700 in the Linux script). SIDs instead of names: they work on every Windows language.
  & (Join-Path $env:SystemRoot 'System32\icacls.exe') $BackupDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "icacls $BackupDir failed (exit $LASTEXITCODE)" }

  # 1. Database (custom format: compressed, restore with pg_restore). Written to .tmp first, so a failed dump never
  # leaves a broken file with the real name (and never replaces a good dump of the same day).
  $dump = Join-Path $BackupDir "$DbName-$stamp.dump"
  & (Join-Path $PgBin 'pg_dump.exe') -Fc -h $DbHost -p $DbPort -U $DbUser -w -f "$dump.tmp" $DbName
  if ($LASTEXITCODE -ne 0) {
    Remove-Item -LiteralPath "$dump.tmp" -Force -ErrorAction SilentlyContinue
    throw "pg_dump failed (exit $LASTEXITCODE)"
  }
  Move-Item -LiteralPath "$dump.tmp" -Destination $dump -Force

  # 2. File mirror
  $mirror = Join-Path $BackupDir 'files'
  $deletedRoot = Join-Path $mirror '_deleted'
  $copied = 0; $moved = 0; $purged = 0
  foreach ($name in 'uploads', 'decisions') {
    $source = Join-Path $DataRoot $name
    if (-not (Test-Path -LiteralPath $source)) { throw "source folder missing: $source (nothing moved)" }
  }
  foreach ($name in 'uploads', 'decisions') {
    $source = Join-Path $DataRoot $name
    $target = Join-Path $mirror $name
    New-Item -ItemType Directory -Force -Path $target | Out-Null

    # 2a. Gone from the source -> move to _deleted\<today>\<name>\<relative path>
    $inSource = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($rel in Get-RelativeFiles $source) { [void] $inSource.Add($rel) }
    foreach ($rel in Get-RelativeFiles $target) {
      if ($inSource.Contains($rel)) { continue }
      $dest = Join-Path (Join-Path (Join-Path $deletedRoot $stamp) $name) $rel
      New-Item -ItemType Directory -Force -Path (Split-Path $dest -Parent) | Out-Null
      Move-Item -LiteralPath (Join-Path $target $rel) -Destination $dest -Force
      $moved++
    }

    # 2b. Copy only new or changed files. /XX: never list or touch extra files; /FP /NDL /NJH /NJS /NC /NS /NP:
    # the output is exactly one line (full path) per copied file.
    $out = & $robocopy $source $target /E /XX /COPY:DAT /R:2 /W:5 /NP /NDL /NJH /NJS /NC /NS /FP
    $code = $LASTEXITCODE
    if ($code -ge 8) { throw "robocopy $name failed (exit $code)" }
    $copied += @($out | Where-Object { $_ -and $_.Trim() }).Count
  }

  # 2c. Purge _deleted\<date> folders older than -KeepDeletedDays
  $keptDeleted = 0
  if (Test-Path -LiteralPath $deletedRoot) {
    $cutoff = (Get-Date).Date.AddDays(-$KeepDeletedDays)
    foreach ($dir in Get-ChildItem -LiteralPath $deletedRoot -Directory) {
      $day = [datetime]::MinValue
      $isDate = [datetime]::TryParseExact($dir.Name, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::None, [ref] $day)
      $count = @(Get-ChildItem -LiteralPath $dir.FullName -Recurse -File -Force).Count
      if ($isDate -and $day -lt $cutoff) {
        Remove-Item -LiteralPath $dir.FullName -Recurse -Force
        $purged += $count
      } else {
        $keptDeleted += $count
      }
    }
  }

  # 3. Keep -KeepDays days of dumps (and remove old full zips of earlier versions)
  $limit = (Get-Date).AddDays(-$KeepDays)
  Get-ChildItem -Path $BackupDir -File |
    Where-Object { ($_.Extension -eq '.dump' -or $_.Name -like 'uploads-*.zip') -and $_.LastWriteTime -lt $limit } |
    Remove-Item -Force

  $dumpMb = [math]::Round((Get-Item $dump).Length / 1MB, 1)
  Write-Log ("OK  dump {0}-{1}.dump {2} MB; files copied {3}, moved to _deleted {4}, kept-deleted {5}, purged {6}" -f `
      $DbName, $stamp, $dumpMb, $copied, $moved, $keptDeleted, $purged)
  exit 0
} catch {
  Write-Log "ERROR  $($_.Exception.Message)"
  exit 1
} finally {
  Remove-Item Env:\PGPASSFILE -ErrorAction SilentlyContinue
}
