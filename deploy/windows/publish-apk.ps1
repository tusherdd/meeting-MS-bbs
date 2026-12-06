#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Publishes a new Android APK of the BBS Meeting app (v1.25, DEPLOY.md B14).

.DESCRIPTION
  1. Checks the APK (exists, is a ZIP/APK file) and the version (versionCode must be HIGHER than the
     published one; MinVersionCode not above VersionCode).
  2. Creates the downloads folder if needed and gives the service account READ permission only.
  3. Copies the APK there as bbs-meeting.apk (the old one is kept as bbs-meeting.previous.apk).
  4. Backs up <AppDir>\backend\.env to <SecretsDir>\backend.env.before-apk-<timestamp>, then sets
     APP_DOWNLOADS_DIR and ANDROID_APP_* in it (UTF-8 without BOM; other lines unchanged).
  5. Restarts bbs-meeting-api and checks GET /api/v1/app/android-version.
  Never prints .env values other than the ANDROID_APP_* / APP_DOWNLOADS_DIR lines it writes.
  Server layout (v1.25): app C:\bbs\app, data F:\bbs\{uploads,decisions,logs,backups,secrets,app-downloads}.
  Which APK (mobile/README.md): build with
    flutter build apk --release --target-platform android-arm64   (about 27 MB, 64-bit ARM phones)
  Use the universal build (flutter build apk --release, about 72 MB) only if 32-bit phones must install it.
  Never publish a debug build (about 250 MB) or an APK signed with the debug key.

.EXAMPLE
  .\publish-apk.ps1 -ApkPath C:\Users\admin\Desktop\app-release.apk -VersionCode 2 -VersionName 1.0.1 `
                    -Notes "Faster downloads"
.EXAMPLE
  # Force every older app to update (no "later" button below build 2):
  .\publish-apk.ps1 -ApkPath .\app-release.apk -VersionCode 3 -VersionName 1.0.2 -MinVersionCode 2
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [string] $ApkPath,
  [Parameter(Mandatory = $true)] [ValidateRange(1, 2100000000)] [int] $VersionCode,
  [Parameter(Mandatory = $true)] [string] $VersionName,
  [ValidateRange(0, 2100000000)] [int] $MinVersionCode = 0,
  [string] $Notes = '',
  [string] $DownloadsDir = 'F:\bbs\app-downloads',
  [string] $AppDir = 'C:\bbs\app',
  [string] $SecretsDir = 'F:\bbs\secrets',
  [string] $LogDir = 'F:\bbs\logs',
  [string] $ServiceUser = 'bbsmeeting',
  [string] $ServiceName = 'bbs-meeting-api',
  [string] $ApiBase = 'http://127.0.0.1:4000'
)

$ErrorActionPreference = 'Stop'
$ApkName = 'bbs-meeting.apk'

function Fail([string] $Message) {
  Write-Host "STOP: $Message" -ForegroundColor Red
  exit 1
}

# --- 1. Checks (nothing is changed before all of them pass) ------------------------------------
if (-not (Test-Path -LiteralPath $ApkPath -PathType Leaf)) { Fail "APK not found: $ApkPath" }
$apk = Get-Item -LiteralPath $ApkPath
if ($apk.Length -lt 1024) { Fail 'The APK file is too small.' }
$stream = [IO.File]::OpenRead($apk.FullName)
try {
  $head = New-Object byte[] 4
  [void] $stream.Read($head, 0, 4)
} finally { $stream.Dispose() }
if ($head[0] -ne 0x50 -or $head[1] -ne 0x4B -or $head[2] -ne 0x03 -or $head[3] -ne 0x04) {
  Fail 'The file is not an APK (no ZIP header).'
}
if ($VersionName -notmatch '^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$') {
  Fail 'VersionName must look like 1.0.1 (letters, digits, . + -; at most 40 characters).'
}
if ($MinVersionCode -gt $VersionCode) { Fail 'MinVersionCode must not be greater than VersionCode.' }
if ($Notes.Length -gt 1000) { Fail 'Notes: at most 1000 characters.' }
if ($Notes -match '["\r\n]') { Fail 'Notes: one line, no double quotes (").' }
$EnvFile = Join-Path $AppDir 'backend\.env'
if (-not (Test-Path -LiteralPath $EnvFile -PathType Leaf)) {
  Fail "backend .env not found: $EnvFile. Is the app installed in $AppDir? Use -AppDir <folder> (the folder that contains backend\.env)."
}
if (-not (Test-Path -LiteralPath $SecretsDir -PathType Container)) {
  Fail "Backup folder for .env not found: $SecretsDir (use -SecretsDir)."
}
if (-not (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) { Fail "Service $ServiceName not found." }

$utf8NoBom = New-Object Text.UTF8Encoding $false
$lines = [Collections.Generic.List[string]]::new()
foreach ($l in [IO.File]::ReadAllLines($EnvFile, $utf8NoBom)) { $lines.Add($l) }

$current = 0
foreach ($l in $lines) {
  if ($l -match '^\s*ANDROID_APP_VERSION_CODE\s*=\s*"?(\d+)"?\s*$') { $current = [int] $Matches[1] }
}
if ($VersionCode -le $current) {
  Fail "VersionCode $VersionCode must be higher than the published $current (Android installs only a higher versionCode; bump it in mobile/pubspec.yaml and build again)."
}

# --- 2. Folder + read permission for the service account ---------------------------------------
if (-not (Test-Path -LiteralPath $DownloadsDir)) {
  New-Item -ItemType Directory -Path $DownloadsDir | Out-Null
  Write-Host "Created $DownloadsDir"
}
& icacls $DownloadsDir /grant "${ServiceUser}:(OI)(CI)RX" | Out-Null
if ($LASTEXITCODE -ne 0) { Fail "icacls could not give $ServiceUser read permission on $DownloadsDir" }

# --- 3. Copy the APK (temp name first, then replace) -------------------------------------------
$target = Join-Path $DownloadsDir $ApkName
$temp = Join-Path $DownloadsDir "$ApkName.uploading"
Copy-Item -LiteralPath $apk.FullName -Destination $temp -Force
if (Test-Path -LiteralPath $target) {
  Copy-Item -LiteralPath $target -Destination (Join-Path $DownloadsDir 'bbs-meeting.previous.apk') -Force
}
Move-Item -LiteralPath $temp -Destination $target -Force
$hash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
Write-Host "APK: $target ($([math]::Round($apk.Length / 1MB, 1)) MB, SHA-256 $hash)"

# --- 4. backend\.env (backup first) ----------------------------------------------------------
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $SecretsDir "backend.env.before-apk-$stamp"
Copy-Item -LiteralPath $EnvFile -Destination $backup
Write-Host "Backup of .env: $backup"
$values = [ordered] @{
  APP_DOWNLOADS_DIR            = ($DownloadsDir -replace '\\', '/')
  ANDROID_APP_VERSION_CODE     = "$VersionCode"
  ANDROID_APP_VERSION_NAME     = $VersionName
  ANDROID_APP_MIN_VERSION_CODE = "$MinVersionCode"
  ANDROID_APP_NOTES            = '"' + $Notes + '"'
}
foreach ($key in $values.Keys) {
  $line = "$key=$($values[$key])"
  $index = -1
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match "^\s*#?\s*$key\s*=") { $index = $i; break }
  }
  if ($index -ge 0) { $lines[$index] = $line } else { $lines.Add($line) }
}
[IO.File]::WriteAllLines($EnvFile, $lines, $utf8NoBom)
Write-Host "Updated $EnvFile (APP_DOWNLOADS_DIR, ANDROID_APP_*)"

# --- 5. Restart + check ------------------------------------------------------------------------
Restart-Service -Name $ServiceName
$ok = $false
for ($try = 1; $try -le 12 -and -not $ok; $try++) {
  Start-Sleep -Seconds 5
  try {
    $v = Invoke-RestMethod -Uri "$ApiBase/api/v1/app/android-version" -TimeoutSec 10
    if ($v.versionCode -eq $VersionCode) { $ok = $true }
  } catch { }
}
if (-not $ok) {
  Fail "$ServiceName did not answer with versionCode $VersionCode within 60 s. Check $LogDir\bbs-meeting-api*.log (a wrong .env value stops the API). The previous .env is $backup."
}
Write-Host "Published: $($v.versionName) (versionCode $($v.versionCode), minSupported $($v.minSupportedVersionCode))" -ForegroundColor Green
Write-Host "Download page: <FRONTEND_URL>/app   APK: $($v.apkUrl)"
