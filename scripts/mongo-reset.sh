#!/usr/bin/env bash
# Purge the local "energy" database and rebuild it from infra/mongo/setup.js and seed.js.
# A backup is always made first (scripts/mongo-backup.sh); if it fails, nothing is dropped.
#   bash scripts/mongo-reset.sh --dry-run   # show the steps only
#   bash scripts/mongo-reset.sh --yes       # do it
# api and ingest are stopped first so nothing writes during the purge; start them again after.
# When run-app.sh started the stack, first run ./run-app.sh stop api and stop ingest, so its
# watchdog does not restart them in the middle of the purge.
# Undo: bash scripts/mongo-restore.sh <archive printed by the backup> --yes. Local stack only.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
DOCKER="${DOCKER:-docker}"
NODE="${NODE:-node}"
URI="mongodb://localhost:27017/?directConnection=true"

steps=(
  "1. back up the energy database (scripts/mongo-backup.sh); stop here if it fails"
  "2. stop api and ingest so nothing writes during the purge"
  "3. drop the energy database"
  "4. run mongo-rs-init again: setup.js (collections, indexes) and seed.js (sites, gateways, nodes, meters, ACs, parameter catalog)"
  "5. fill the previous months with mock history (infra/mongo/history.mjs): 36 months of meter readings and AC state"
  "6. print the new collections and document counts"
)

case "${1:-}" in
  --dry-run)
    printf '%s\n' "${steps[@]}"
    exit 0
    ;;
  --yes) ;;
  *)
    echo "This deletes every document of the local energy database (after a backup)." >&2
    printf '%s\n' "${steps[@]}" >&2
    echo "Run with --dry-run to only show the steps, or --yes to do it." >&2
    exit 2
    ;;
esac

echo "${steps[0]}"
backup_output="$(bash scripts/mongo-backup.sh)" || {
  echo "Backup failed: the database was not touched." >&2
  exit 1
}
echo "$backup_output"
archive="$(sed -n 's/^ARCHIVE=//p' <<<"$backup_output" | tail -1)"
if [[ -z "$archive" ]]; then
  echo "Backup did not report its archive: the database was not touched." >&2
  exit 1
fi

echo "${steps[1]}"
"$DOCKER" compose stop api ingest

echo "${steps[2]}"
"$DOCKER" compose exec -T mongo mongosh "$URI" --quiet --eval 'printjson(db.getSiblingDB("energy").dropDatabase())'

echo "${steps[3]}"
"$DOCKER" compose run --rm mongo-rs-init

echo "${steps[4]}"
"$NODE" infra/mongo/history.mjs

echo "${steps[5]}"
"$DOCKER" compose exec -T mongo mongosh "$URI" --quiet --eval \
  'const energy = db.getSiblingDB("energy"); energy.getCollectionNames().sort().forEach((name) => print(name + " " + energy.getCollection(name).countDocuments()))'

echo ""
echo "Done. Backup kept at $archive (undo: bash scripts/mongo-restore.sh $archive --yes)."
echo "Start api and ingest again: docker compose --profile apps up -d --build api ingest"
