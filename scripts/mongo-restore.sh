#!/usr/bin/env bash
# Put a backup made by scripts/mongo-backup.sh back into the local "energy" database.
# Every collection in the archive replaces the current one (mongorestore --drop).
#   bash scripts/mongo-restore.sh backups/mongo/energy-<date>-<time>.archive.gz --yes
# Restart api and ingest afterwards. Local stack only.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
DOCKER="${DOCKER:-docker}"
URI="mongodb://localhost:27017/?directConnection=true"

archive="${1:-}"
confirm="${2:-}"

if [[ -z "$archive" || ! -s "$archive" ]]; then
  echo "Usage: bash scripts/mongo-restore.sh <archive.gz> --yes  (the archive must exist and not be empty)" >&2
  exit 2
fi
if [[ "$confirm" != "--yes" ]]; then
  echo "This replaces the collections of the energy database with the ones in $archive." >&2
  echo "Run again with --yes to do it." >&2
  exit 2
fi

"$DOCKER" compose exec -T mongo mongorestore --uri "$URI" --nsInclude="energy.*" --drop --archive --gzip <"$archive"
echo "Restored the energy database from $archive. Restart api and ingest."
