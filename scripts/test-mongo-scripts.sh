#!/usr/bin/env bash
# Tests for the MongoDB backup, restore and reset scripts. A stub `docker` records every call,
# so no container or data is touched.
#   bash scripts/test-mongo-scripts.sh
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

PASS=0
FAIL=0
check() {
  local name="$1"
  shift
  if "$@"; then
    PASS=$((PASS + 1))
    echo "ok   - $name"
  else
    FAIL=$((FAIL + 1))
    echo "FAIL - $name"
  fi
}

# Stub docker: logs its arguments; prints fake counts for mongosh and fake bytes for mongodump.
# STUB_EMPTY_DUMP=1 makes mongodump print nothing (a failed backup).
cat >"$WORK/docker" <<'STUB'
#!/usr/bin/env bash
echo "$*" >>"$STUB_LOG"
case "$*" in
  *mongodump*) [[ "${STUB_EMPTY_DUMP:-0}" == 1 ]] || printf 'FAKEARCHIVE' ;;
  *mongosh*countDocuments*) echo "sites 3"; echo "readings_energy 42" ;;
esac
exit 0
STUB
chmod +x "$WORK/docker"
# Stub node: logs the history script it is asked to run.
cat >"$WORK/node" <<'STUB'
#!/usr/bin/env bash
echo "node $*" >>"$STUB_LOG"
exit 0
STUB
chmod +x "$WORK/node"
export NODE="$WORK/node"
export DOCKER="$WORK/docker"
export STUB_LOG="$WORK/calls.log"
export BACKUP_DIR="$WORK/backups"

fresh() { rm -rf "$STUB_LOG" "$BACKUP_DIR"; unset STUB_EMPTY_DUMP; }

t_backup_writes_a_non_empty_archive_and_the_counts() {
  fresh
  out="$(bash "$ROOT/scripts/mongo-backup.sh")" || return 1
  archive="$(ls "$BACKUP_DIR"/energy-*.archive.gz)"
  [[ -s "$archive" ]] && [[ "$(cat "$archive")" == "FAKEARCHIVE" ]] &&
    grep -q "readings_energy 42" "$BACKUP_DIR"/energy-*.counts.txt &&
    [[ "$out" == *"ARCHIVE=$archive"* ]]
}

t_backup_fails_and_removes_an_empty_archive() {
  fresh
  STUB_EMPTY_DUMP=1 bash "$ROOT/scripts/mongo-backup.sh" >/dev/null 2>&1 && return 1
  ! ls "$BACKUP_DIR"/energy-*.archive.gz >/dev/null 2>&1
}

t_backup_dumps_only_the_energy_database() {
  fresh
  bash "$ROOT/scripts/mongo-backup.sh" >/dev/null || return 1
  grep -q "exec -T mongo mongodump .*--db energy --archive --gzip" "$STUB_LOG"
}

t_reset_refuses_without_yes() {
  fresh
  bash "$ROOT/scripts/mongo-reset.sh" >/dev/null 2>&1 && return 1
  [[ ! -s "$STUB_LOG" ]]
}

t_reset_dry_run_lists_backup_before_drop_and_touches_nothing() {
  fresh
  out="$(bash "$ROOT/scripts/mongo-reset.sh" --dry-run)" || return 1
  [[ ! -s "$STUB_LOG" ]] || return 1
  backup_line="$(grep -n "back up" <<<"$out" | head -1 | cut -d: -f1)"
  drop_line="$(grep -n "drop" <<<"$out" | head -1 | cut -d: -f1)"
  seed_line="$(grep -n "seed" <<<"$out" | head -1 | cut -d: -f1)"
  [[ -n "$backup_line" && -n "$drop_line" && -n "$seed_line" ]] &&
    ((backup_line < drop_line && drop_line < seed_line))
}

t_reset_fills_the_previous_months_after_the_seed() {
  fresh
  bash "$ROOT/scripts/mongo-reset.sh" --yes >/dev/null || return 1
  seed="$(grep -n "run --rm mongo-rs-init" "$STUB_LOG" | head -1 | cut -d: -f1)"
  history="$(grep -n "node infra/mongo/history.mjs" "$STUB_LOG" | head -1 | cut -d: -f1)"
  [[ -n "$seed" && -n "$history" ]] && ((seed < history))
}

t_reset_dry_run_mentions_the_history_step() {
  fresh
  bash "$ROOT/scripts/mongo-reset.sh" --dry-run | grep -q "history"
}

t_reset_backs_up_then_drops_then_reseeds() {
  fresh
  bash "$ROOT/scripts/mongo-reset.sh" --yes >/dev/null || return 1
  dump="$(grep -n "mongodump" "$STUB_LOG" | head -1 | cut -d: -f1)"
  drop="$(grep -n "dropDatabase" "$STUB_LOG" | head -1 | cut -d: -f1)"
  seed="$(grep -n "run --rm mongo-rs-init" "$STUB_LOG" | head -1 | cut -d: -f1)"
  [[ -n "$dump" && -n "$drop" && -n "$seed" ]] && ((dump < drop && drop < seed)) &&
    grep -q "stop api ingest" "$STUB_LOG"
}

t_reset_never_drops_when_the_backup_fails() {
  fresh
  STUB_EMPTY_DUMP=1 bash "$ROOT/scripts/mongo-reset.sh" --yes >/dev/null 2>&1 && return 1
  ! grep -q "dropDatabase" "$STUB_LOG"
}

t_restore_needs_an_existing_archive_and_yes() {
  fresh
  bash "$ROOT/scripts/mongo-restore.sh" >/dev/null 2>&1 && return 1
  bash "$ROOT/scripts/mongo-restore.sh" "$WORK/missing.archive.gz" --yes >/dev/null 2>&1 && return 1
  printf 'FAKEARCHIVE' >"$WORK/real.archive.gz"
  bash "$ROOT/scripts/mongo-restore.sh" "$WORK/real.archive.gz" >/dev/null 2>&1 && return 1
  [[ ! -s "$STUB_LOG" ]]
}

t_restore_replaces_the_energy_database_from_the_archive() {
  fresh
  printf 'FAKEARCHIVE' >"$WORK/real.archive.gz"
  bash "$ROOT/scripts/mongo-restore.sh" "$WORK/real.archive.gz" --yes >/dev/null || return 1
  grep -q "exec -T mongo mongorestore .*--drop --archive --gzip" "$STUB_LOG" &&
    grep -q "nsInclude=energy\.\*" "$STUB_LOG"
}

check "backup writes a non-empty archive and the document counts" t_backup_writes_a_non_empty_archive_and_the_counts
check "backup fails and removes an empty archive" t_backup_fails_and_removes_an_empty_archive
check "backup dumps only the energy database" t_backup_dumps_only_the_energy_database
check "reset refuses without --yes" t_reset_refuses_without_yes
check "reset --dry-run lists backup, drop, seed in order and touches nothing" t_reset_dry_run_lists_backup_before_drop_and_touches_nothing
check "reset backs up, then drops, then reseeds" t_reset_backs_up_then_drops_then_reseeds
check "reset fills the previous months after the seed" t_reset_fills_the_previous_months_after_the_seed
check "reset --dry-run mentions the history step" t_reset_dry_run_mentions_the_history_step
check "reset never drops when the backup fails" t_reset_never_drops_when_the_backup_fails
check "restore needs an existing archive and --yes" t_restore_needs_an_existing_archive_and_yes
check "restore replaces the energy database from the archive" t_restore_replaces_the_energy_database_from_the_archive

echo ""
echo "$PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
