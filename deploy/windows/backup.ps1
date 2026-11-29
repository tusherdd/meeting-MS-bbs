<#
.SYNOPSIS
  Daily backup of BBS Meeting on Windows (v1.22.1): database dump + zip of the upload folders, 14 days kept.

.DESCRIPTION
  1. pg_dump in custom format (-Fc)  -> <BackupDir>\bbs_meeting-YYYY-MM-DD.dump
  2. zip of <DataRoot>\uploads and <DataRoot>\decisions -> <BackupDir>\uploads-YYYY-MM-DD.zip
  3. deletes .dump / .zip files in <BackupDir> older than -KeepDays (default 14)
  4. writes one line per run to <BackupDir>\backup.log; exit code 1 on any error (Task Scheduler shows it)

  The database password is NEVER in this script or in the task: pg_dump reads it from the file in
  PGPASSFILE (default <DataRoot>\secrets\pgpass.conf, one line  127.0.0.1:5432:bbs_meeting:<db user>:<password>),
  which only SYSTEM and Administrators may read (DEPLOY.md Part B, backups).

  Restore: deploy/restore.md. Copy <BackupDir> to a second machine / disk regularly.

.EXAMPLE
  # by hand (elevated PowerShell)
  powershell -NoProfile -ExecutionPolicy Bypass -File C:\bbs-meeting\app\deploy\windows\backup.ps1

.EXAMPLE
  # schedule daily at 02:30 as SYSTEM (elevated PowerShell, once)
  $action  = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\bbs-meeting\app\deploy\windows\backup.ps1'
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
  [int]    $KeepDays = 14
)

$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$log = Join-Path $BackupDir 'backup.log'
$stamp = Get-Date -Format 'yyyy-MM-dd'
function Write-Log([string] $text) {
  Add-Content -Path $log -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $text)
}

try {
  if (-not $PgPassFile) { $PgPassFile = Join-Path $DataRoot 'secrets\pgpass.conf' }
  if (-not (Test-Path $PgPassFile)) { throw "pgpass file missing: $PgPassFile" }
  $env:PGPASSFILE = $PgPassFile

  # 1. Database (custom format: compressed, restore with pg_restore)
  $dump = Join-Path $BackupDir "$DbName-$stamp.dump"
  & (Join-Path $PgBin 'pg_dump.exe') -Fc -h $DbHost -p $DbPort -U $DbUser -w -f $dump $DbName
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed (exit $LASTEXITCODE)" }

  # 2. Upload folders (profile photos + private meeting files)
  $folders = @('uploads', 'decisions') | ForEach-Object { Join-Path $DataRoot $_ } | Where-Object { Test-Path $_ }
  $zip = Join-Path $BackupDir "uploads-$stamp.zip"
  if ($folders) {
    Compress-Archive -Path $folders -DestinationPath $zip -CompressionLevel Optimal -Force
  }

  # 3. Keep -KeepDays days
  $limit = (Get-Date).AddDays(-$KeepDays)
  Get-ChildItem -Path $BackupDir -File |
    Where-Object { ($_.Extension -in '.dump', '.zip') -and $_.LastWriteTime -lt $limit } |
    Remove-Item -Force

  $sizeMb = [math]::Round(((Get-Item $dump).Length + $(if (Test-Path $zip) { (Get-Item $zip).Length } else { 0 })) / 1MB, 1)
  Write-Log "OK  $DbName-$stamp.dump + uploads-$stamp.zip ($sizeMb MB)"
  exit 0
} catch {
  Write-Log "ERROR  $($_.Exception.Message)"
  exit 1
} finally {
  Remove-Item Env:\PGPASSFILE -ErrorAction SilentlyContinue
}
