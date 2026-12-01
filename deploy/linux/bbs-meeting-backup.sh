#!/usr/bin/env bash
# Daily backup of BBS Meeting on Ubuntu (v1.23). Run as root from /etc/cron.d/bbs-meeting-backup.
#
# 1. Database: pg_dump custom format (-Fc) as the postgres user -> $BACKUP_DIR/bbs_meeting-YYYY-MM-DD.dump;
#    dumps older than KEEP_DAYS (default 14) are deleted.
# 2. Files: ONE mirror folder $BACKUP_DIR/files that copies only new or changed files:
#      files/uploads     <- $DATA_ROOT/uploads     (profile photos)
#      files/decisions   <- $DATA_ROOT/decisions   (DECISION_UPLOAD_DIR: notices, attachments, minutes)
#      files/_deleted/YYYY-MM-DD/uploads|decisions/...   files that disappeared on that day
#    How "kept after deletion" works (no database, no list file - the folder name is the only state):
#      a. every file in the mirror that no longer exists in the source (e.g. removed by the storage limit,
#         SPEC.md §6.14, or deleted by a user) is MOVED to files/_deleted/<today>/ with its relative path;
#      b. rsync then copies only new or changed files (no --delete: it never removes anything);
#      c. every files/_deleted/<date> folder older than KEEP_DELETED_DAYS (default 30) is removed.
#    So a removed file stays in the backup for KEEP_DELETED_DAYS after the night it disappeared, then it is
#    purged. A file that comes back is simply copied again. files/uploads and files/decisions are always an
#    exact copy of the source as of the last run.
# 3. Old full archives of earlier versions (uploads-YYYY-MM-DD.tar.gz) are deleted after KEEP_DAYS too.
# 4. One line per run in $BACKUP_DIR/backup.log with the counts (copied, moved to _deleted, kept-deleted in
#    total, purged) and the dump size; exit code 1 on any error (cron mails / the log shows it).
#
# Safety: when a source folder is missing (wrong DATA_ROOT, disk not mounted) the run STOPS with an error before
# anything is moved, so an empty source never empties the mirror.
# No password here: pg_dump runs as the postgres OS user (peer authentication).
# Restore: deploy/restore.md. Copy $BACKUP_DIR to a second machine / disk regularly.
#
# Settings (environment variables, defaults in brackets): BACKUP_DIR [/var/backups/bbs-meeting],
# DATA_ROOT [/opt/bbs-meeting], DB_NAME [bbs_meeting], KEEP_DAYS [14], KEEP_DELETED_DAYS [30].
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/bbs-meeting}"
DATA_ROOT="${DATA_ROOT:-/opt/bbs-meeting}"
DB_NAME="${DB_NAME:-bbs_meeting}"
KEEP_DAYS="${KEEP_DAYS:-14}"
KEEP_DELETED_DAYS="${KEEP_DELETED_DAYS:-30}"

STAMP="$(date +%F)"
LOG="$BACKUP_DIR/backup.log"
MIRROR="$BACKUP_DIR/files"
DELETED="$MIRROR/_deleted"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
log() { printf '%s  %s\n' "$(date '+%F %T')" "$1" >> "$LOG"; }
fail() { log "ERROR  $1"; exit 1; }
trap 'fail "line $LINENO: command failed (exit $?)"' ERR

# Relative paths of all files below $1, sorted bytewise (empty when the folder does not exist).
list_files() {
  if [ -d "$1" ]; then (cd "$1" && find . -type f -printf '%P\n' | LC_ALL=C sort); fi
}

# 1. Database
DUMP="$BACKUP_DIR/$DB_NAME-$STAMP.dump"
# A failed dump leaves no partial .tmp file behind (the retention below only removes *.dump).
runuser -u postgres -- pg_dump -Fc "$DB_NAME" > "$DUMP.tmp" || { rm -f "$DUMP.tmp"; fail "pg_dump failed"; }
mv "$DUMP.tmp" "$DUMP"

# 2. File mirror
for name in uploads decisions; do
  [ -d "$DATA_ROOT/$name" ] || fail "source folder missing: $DATA_ROOT/$name (nothing moved)"
done

copied=0; moved=0; purged=0; kept=0
for name in uploads decisions; do
  src="$DATA_ROOT/$name"; dst="$MIRROR/$name"
  mkdir -p "$dst"

  # 2a. Gone from the source -> move to _deleted/<today>/<name>/<relative path>
  while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    target="$DELETED/$STAMP/$name/$rel"
    mkdir -p "$(dirname "$target")"
    mv -f "$dst/$rel" "$target"
    moved=$((moved + 1))
  done < <(LC_ALL=C comm -13 <(list_files "$src") <(list_files "$dst"))

  # 2b. Copy only new or changed files; count the ">f" lines of --itemize-changes.
  changes="$(rsync -a --itemize-changes "$src/" "$dst/")" || fail "rsync $name failed"
  n=$(printf '%s\n' "$changes" | grep -c '^>f' || true)
  copied=$((copied + n))
done
find "$MIRROR/uploads" "$MIRROR/decisions" -mindepth 1 -type d -empty -delete

# 2c. Purge _deleted/<date> folders older than KEEP_DELETED_DAYS (the date is the folder name)
if [ -d "$DELETED" ]; then
  cutoff="$(date -d "-$KEEP_DELETED_DAYS days" +%F)"
  for dir in "$DELETED"/*/; do
    [ -d "$dir" ] || continue
    day="$(basename "$dir")"
    count=$(find "$dir" -type f | wc -l)
    if [[ "$day" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ && "$day" < "$cutoff" ]]; then
      rm -rf -- "$dir"
      purged=$((purged + count))
    else
      kept=$((kept + count))
    fi
  done
fi

# 3. Keep KEEP_DAYS days of dumps (and remove old full archives of earlier versions)
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name '*.dump' -o -name 'uploads-*.tar.gz' \) -mtime +"$KEEP_DAYS" -delete

size_mb=$(awk -v b="$(stat -c %s "$DUMP")" 'BEGIN { printf "%.1f", b / 1048576 }')
log "OK  dump $DB_NAME-$STAMP.dump $size_mb MB; files copied $copied, moved to _deleted $moved, kept-deleted $kept, purged $purged"
