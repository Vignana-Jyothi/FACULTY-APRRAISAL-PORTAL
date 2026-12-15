#!/usr/bin/env bash
# Back up the database AND the uploaded proof files, together.
#
# Proof files live on disk in the uploads folder, not in Postgres. A pg_dump on
# its own restores a database full of rows pointing at files that are gone, so
# this writes both halves into one timestamped folder:
#
#   backups/2026-09-10_020000/
#     db.dump          pg_dump custom format — restore with pg_restore
#     uploads.tar.gz   the whole uploads folder
#     MANIFEST         sizes, checksums, and a proof-row vs file cross-check
#
# It is written as <stamp>.partial and renamed only once every step succeeded,
# so a half-finished backup is never mistaken for a good one. Old backups are
# pruned only after a successful run, so a failing job never eats the last
# good copies.
#
# Nothing about the deployment is written down here: the uploads location, the
# database name and user, and the container names are all read back from the
# running stack, so a renamed compose project or a changed UPLOAD_DIR needs no
# edit to this file or to the cron line.
#
# Run on the Docker host, from anywhere, as a user in the docker group:
#   scripts/backup.sh
# Nightly at 02:00 via cron:
#   0 2 * * * /srv/p1/scripts/backup.sh >> /srv/p1/backups/backup.log 2>&1
#
# Restore steps: DEPLOYMENT.md, "Backups and restore".
#
# Environment (all optional):
#   BACKUP_DIR       where backups go                    (default ./backups)
#   UPLOADS_PATH     host folder holding the uploads. Leave it unset: the
#                    folder is found from the running container's own mount.
#                    Set it only to archive a copy somewhere else.
#   KEEP_DAYS        delete backups older than this      (default 14; 0 keeps all)
#   COMPOSE_FILE     compose file with the services      (default docker-compose.prod.yml)
#   BACKEND_SERVICE  service holding the uploads         (default backend)
#   DB_SERVICE       service running Postgres            (default postgres)
#   DATABASE_URL     if set, dump this database with a local pg_dump/psql
#                    instead of the container (dev machines, managed databases)
#   PG_BIN           folder holding pg_dump/psql for DATABASE_URL mode (default: PATH)
#
# Relative paths are taken from the repo root.

set -euo pipefail

cd "$(dirname "$0")/.."

BACKUP_DIR="${BACKUP_DIR:-./backups}"
UPLOADS_PATH="${UPLOADS_PATH:-}"
KEEP_DAYS="${KEEP_DAYS:-14}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
BACKEND_SERVICE="${BACKEND_SERVICE:-backend}"
DB_SERVICE="${DB_SERVICE:-postgres}"

die() { echo "backup: $*" >&2; exit 1; }
nonblank() { grep -v '^$' || true; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
bytes() { wc -c < "$1" | tr -d ' '; }

# ── Finding the running containers ──────────────────────────────────────────
# `docker compose ps` is the direct route, but it parses the compose file, so a
# checkout without the .env that file interpolates (${DB_PASSWORD:?...}) makes
# it fail. Compose stamps the project, its directory and its compose file onto
# every container it starts, so fall back to reading those labels back.

compose_project() {
  if [ -n "${COMPOSE_PROJECT_NAME:-}" ]; then printf '%s\n' "$COMPOSE_PROJECT_NAME"; return 0; fi
  local want_dir want_file project wdir cfgs cfg saved_ifs
  want_dir=$(basename "$PWD")
  want_file=$(basename "$COMPOSE_FILE")
  while IFS='|' read -r project wdir cfgs; do
    [ -n "$project" ] && [ -n "$wdir" ] || continue
    [ "$(basename "$wdir")" = "$want_dir" ] || continue
    saved_ifs=$IFS
    IFS=','; set -f; local -a list=($cfgs); set +f; IFS=$saved_ifs
    for cfg in "${list[@]}"; do
      [ "$(basename "$cfg")" = "$want_file" ] || continue
      printf '%s\n' "$project"
      return 0
    done
  done < <(docker ps --filter label=com.docker.compose.project --format \
      '{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.compose.project.working_dir"}}|{{.Label "com.docker.compose.project.config_files"}}' \
      2>/dev/null || true)
  return 1
}

PROJECT_CACHE=""
project_name() {
  if [ -z "$PROJECT_CACHE" ]; then PROJECT_CACHE=$(compose_project || true); fi
  printf '%s\n' "$PROJECT_CACHE"
}

# container id of a compose service, empty if it is not running
container_for() {
  local svc="$1" id project
  id=$(docker compose -f "$COMPOSE_FILE" ps -q "$svc" 2>/dev/null | head -1 || true)
  if [ -z "$id" ]; then
    project=$(project_name)
    if [ -n "$project" ]; then
      id=$(docker ps -q --filter "label=com.docker.compose.project=$project" \
                        --filter "label=com.docker.compose.service=$svc" | head -1 || true)
    fi
  fi
  printf '%s\n' "$id"
}

container_name() { docker inspect -f '{{.Name}}' "$1" 2>/dev/null | sed 's#^/##'; }
# a container's own value for an environment variable, empty if unset
container_env() { docker exec "$1" printenv "$2" 2>/dev/null | tr -d '\r' || true; }

# ── The database half ───────────────────────────────────────────────────────

if [ -n "${DATABASE_URL:-}" ]; then
  SOURCE="DATABASE_URL"
  PGURL="$DATABASE_URL"
  # libpq splits user:password@host at the FIRST "@", Prisma at the last, so a
  # password containing a raw "@" works for the app and breaks pg_dump.
  # Percent-encode any "@" inside the user:password part.
  rest="${PGURL#*://}"
  if [[ "$rest" == *@* ]]; then
    userinfo="${rest%@*}"
    PGURL="${PGURL%%://*}://${userinfo//@/%40}@${rest##*@}"
  fi
  # libpq also rejects Prisma's ?schema= parameter; drop it, keep the rest (sslmode etc.).
  PGURL=$(printf '%s' "$PGURL" | sed -E 's/([?&])schema=[^&]*&?/\1/; s/[?&]$//')
  pgbin() { if [ -n "${PG_BIN:-}" ]; then echo "$PG_BIN/$1"; else echo "$1"; fi; }
  dump_db() { "$(pgbin pg_dump)" --format=custom --no-owner --dbname="$PGURL"; }
  run_sql() { "$(pgbin psql)" --no-psqlrc -At --dbname="$PGURL" -c "$1"; }
else
  command -v docker >/dev/null 2>&1 || die "docker not found. Set DATABASE_URL to dump with a local pg_dump instead."
  DB_CID=$(container_for "$DB_SERVICE")
  [ -n "$DB_CID" ] || die "no running '$DB_SERVICE' container found for the stack in $COMPOSE_FILE. Start it, or set DATABASE_URL."
  # Credentials come from the container, not from a copy kept here.
  DB_USER=$(container_env "$DB_CID" POSTGRES_USER)
  DB_NAME=$(container_env "$DB_CID" POSTGRES_DB)
  [ -n "$DB_USER" ] && [ -n "$DB_NAME" ] || die "could not read POSTGRES_USER/POSTGRES_DB from container $(container_name "$DB_CID")."
  SOURCE="container $(container_name "$DB_CID") ($DB_NAME)"
  dump_db() { docker exec -i "$DB_CID" pg_dump -U "$DB_USER" --format=custom --no-owner "$DB_NAME"; }
  run_sql() { docker exec -i "$DB_CID" psql -U "$DB_USER" -d "$DB_NAME" --no-psqlrc -At -c "$1"; }
fi

# ── Where the proof files are ───────────────────────────────────────────────
# In production /app/uploads is a Docker *named volume*: its host path sits
# under /var/lib/docker (root only) and its name carries the compose project as
# a prefix. Neither belongs in this file, so ask the container: take the mount
# that backs its own UPLOAD_DIR. If this user can read that host path we
# archive it directly; if not, we stream the archive out of the container,
# which needs no root and no host path at all.

UPLOADS_FROM="host"
UPLOADS_LABEL=""
if [ -n "$UPLOADS_PATH" ]; then
  UPLOADS_LABEL="$UPLOADS_PATH"
else
  command -v docker >/dev/null 2>&1 || die "docker not found. Set UPLOADS_PATH to the folder holding the proof files."
  APP_CID=$(container_for "$BACKEND_SERVICE")
  [ -n "$APP_CID" ] || die "no running '$BACKEND_SERVICE' container found for the stack in $COMPOSE_FILE. Start it, or set UPLOADS_PATH. Refusing to write a backup without the proof files."
  UPLOAD_DIR_IN=$(container_env "$APP_CID" UPLOAD_DIR)
  UPLOAD_DIR_IN="${UPLOAD_DIR_IN:-/app/uploads}"
  UPLOADS_PATH=$(docker inspect --format \
    "{{range .Mounts}}{{if eq .Destination \"$UPLOAD_DIR_IN\"}}{{.Source}}{{end}}{{end}}" "$APP_CID" 2>/dev/null || true)
  if [ -z "$UPLOADS_PATH" ]; then
    echo "backup: WARNING — $UPLOAD_DIR_IN in $(container_name "$APP_CID") is not on a volume or bind mount; those files are lost when the container is recreated" >&2
  fi
  if [ -n "$UPLOADS_PATH" ] && [ -d "$UPLOADS_PATH" ] && [ -r "$UPLOADS_PATH" ]; then
    UPLOADS_LABEL="$UPLOADS_PATH"
  else
    # named volume under /var/lib/docker, or any path this user cannot read
    UPLOADS_FROM="container"
    UPLOADS_LABEL="$UPLOAD_DIR_IN in $(container_name "$APP_CID")"
  fi
fi

# Git Bash on Windows: GNU tar reads "C:/..." as a remote host called "C".
if [ "$UPLOADS_FROM" = "host" ] && command -v cygpath >/dev/null 2>&1; then
  BACKUP_DIR=$(cygpath -u "$BACKUP_DIR")
  UPLOADS_PATH=$(cygpath -u "$UPLOADS_PATH")
fi
[ "$UPLOADS_FROM" = "container" ] || [ -d "$UPLOADS_PATH" ] \
  || die "uploads folder '$UPLOADS_PATH' not found. Refusing to write a backup without the proof files."

STAMP="$(date +%Y-%m-%d_%H%M%S)"
FINAL="$BACKUP_DIR/$STAMP"
WORK="$FINAL.partial"
mkdir -p "$WORK"
trap 'echo "backup: FAILED — incomplete output left in $WORK" >&2' ERR

echo "backup: dumping database ($SOURCE)"
dump_db > "$WORK/db.dump"
# A pg_dump custom-format archive starts with the bytes PGDMP.
[ "$(head -c 5 "$WORK/db.dump")" = "PGDMP" ] || die "database dump is empty or not a pg_dump archive: $WORK/db.dump"

echo "backup: archiving $UPLOADS_LABEL"
if [ "$UPLOADS_FROM" = "container" ]; then
  docker exec -i "$APP_CID" tar -czf - -C "$UPLOAD_DIR_IN" . > "$WORK/uploads.tar.gz"
else
  tar -czf "$WORK/uploads.tar.gz" -C "$UPLOADS_PATH" .
fi
# (grep -v exits 1 on an empty folder, which pipefail would treat as a failure)
file_count=$(tar -tzf "$WORK/uploads.tar.gz" | { grep -v '/$' || true; } | nonblank | wc -l | tr -d ' ')

# Every proof row the database knows about should have its file in the archive.
# A gap means proofs were already lost before this ran: the backup still
# completes (it is the best copy there is), but it says so loudly.
# The database stores bare filenames, so compare on the name alone and let the
# uploads folder arrange its subfolders however it likes.
rows=$(run_sql 'SELECT filename FROM "UploadedFile"' | tr -d '\r' | nonblank | sort)
files=$(tar -tzf "$WORK/uploads.tar.gz" | { grep -v '/$' || true; } | sed 's#.*/##' | nonblank | sort -u)
missing=$(comm -23 <(printf '%s\n' "$rows" | nonblank) <(printf '%s\n' "$files" | nonblank))
row_count=$(printf '%s\n' "$rows" | nonblank | wc -l | tr -d ' ')
missing_count=$(printf '%s\n' "$missing" | nonblank | wc -l | tr -d ' ')

{
  echo "created         $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "source          $SOURCE"
  echo "uploads         $UPLOADS_LABEL"
  echo "db.dump         $(bytes "$WORK/db.dump") bytes  sha256 $(sha256 "$WORK/db.dump")"
  echo "uploads.tar.gz  $(bytes "$WORK/uploads.tar.gz") bytes  sha256 $(sha256 "$WORK/uploads.tar.gz")  $file_count files"
  echo "proof rows      $row_count in UploadedFile, $missing_count with no file in the archive"
  if [ "$missing_count" -gt 0 ]; then
    echo "missing files:"
    printf '  %s\n' $missing
  fi
} > "$WORK/MANIFEST"

mv "$WORK" "$FINAL"
trap - ERR
echo "backup: done -> $FINAL"
cat "$FINAL/MANIFEST"

if [ "$missing_count" -gt 0 ]; then
  echo "backup: WARNING — $missing_count proof row(s) have no file on disk; see $FINAL/MANIFEST" >&2
fi

if [ "$KEEP_DAYS" -gt 0 ]; then
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??_*' -mtime +"$KEEP_DAYS" \
    -print -exec rm -rf {} + | sed 's/^/backup: pruned /'
fi
