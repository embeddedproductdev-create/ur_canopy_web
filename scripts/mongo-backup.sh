#!/usr/bin/env bash
# Back up the local MongoDB database "energy" (the docker compose "mongo" service) to a gzip
# archive, with the document count of every collection next to it. Restore with
# scripts/mongo-restore.sh <archive> --yes.
#   bash scripts/mongo-backup.sh
# Writes backups/mongo/energy-<date>-<time>.archive.gz and .counts.txt (backups/ is gitignored:
# the archive holds real data). Local stack only.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
DOCKER="${DOCKER:-docker}"
OUT_DIR="${BACKUP_DIR:-backups/mongo}"
URI="mongodb://localhost:27017/?directConnection=true"

stamp="$(date +%Y%m%d-%H%M%S)"
archive="$OUT_DIR/energy-$stamp.archive.gz"
counts="$OUT_DIR/energy-$stamp.counts.txt"
mkdir -p "$OUT_DIR"

"$DOCKER" compose exec -T mongo mongosh "$URI" --quiet --eval \
  'const energy = db.getSiblingDB("energy"); energy.getCollectionNames().sort().forEach((name) => print(name + " " + energy.getCollection(name).countDocuments()))' \
  >"$counts"

"$DOCKER" compose exec -T mongo mongodump --uri "$URI" --db energy --archive --gzip >"$archive"

if [[ ! -s "$archive" ]]; then
  rm -f "$archive"
  echo "Backup failed: mongodump wrote nothing. Nothing was changed." >&2
  exit 1
fi

echo "Backup written: $archive ($(wc -c <"$archive" | tr -d ' ') bytes)"
echo "Document counts at backup time ($counts):"
cat "$counts"
echo "ARCHIVE=$archive"
