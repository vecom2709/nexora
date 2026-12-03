#!/usr/bin/env bash
#
# Datensicherung des Shops mit Rotation.
#
#   scripts/backup.sh [auto|postgres|docker|pglite]
#
#   postgres  PostgreSQL aus DATABASE_URL (Umgebung oder .env) mit pg_dump          -> shop-db-<Zeit>.dump
#   docker    PostgreSQL im Compose-Dienst "db" (docker compose exec ... pg_dump)   -> shop-db-<Zeit>.dump
#   pglite    eingebettete Datenbank: Verzeichnis .data als Archiv.                 -> shop-pglite-<Zeit>.tar.gz
#             NUR bei gestopptem Shop (und gestopptem Worker) - sonst ist die Sicherung unbrauchbar.
#   auto      (Standard) waehlt: DATABASE_URL=postgres... -> postgres, laufender Compose-Dienst db -> docker,
#             sonst pglite.
#
# Einstellungen ueber Umgebungsvariablen (BACKUP_* ersatzweise aus der .env):
#   BACKUP_DIR        Zielordner (Standard: <Projekt>/backups)
#   BACKUP_KEEP_DAYS  Sicherungen aelter als so viele Tage werden geloescht (Standard: 14)
#   BACKUP_KEEP_MIN   so viele neueste Sicherungen bleiben immer erhalten (Standard: 7)
#   ENV_FILE          Pfad der .env (Standard: <Projekt>/.env)
#   PGLITE_DIR        Datenverzeichnis der eingebetteten Datenbank (Standard: <Projekt>/.data)
#
# Nicht enthalten: die Datei .env. Sie muss getrennt und sicher verwahrt werden - ohne APP_SECRET lassen
# sich die gespeicherten 2FA-Geheimnisse nicht mehr entschluesseln.
#
# Die Sicherung enthaelt personenbezogene Daten: Zielordner schuetzen, Kopie ausser Haus verschluesseln.

set -euo pipefail
umask 077

die() {
  printf 'FEHLER: %s\n' "$*" >&2
  exit 1
}

info() {
  printf '%s\n' "$*"
}

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

MODE="${1:-auto}"
case "$MODE" in
  -h | --help | help)
    sed -n '2,24p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
esac
ENV_FILE="${ENV_FILE:-$ROOT/.env}"
PGLITE_DIR="${PGLITE_DIR:-$ROOT/.data}"

# Liest den letzten Wert eines Schluessels aus der .env (ohne die Datei auszufuehren).
read_env_value() {
  local key="$1" line value=""
  [ -f "$ENV_FILE" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in
      "$key="*) value="${line#*=}" ;;
    esac
  done <"$ENV_FILE"
  case "$value" in
    \"*\")
      value="${value#\"}"
      value="${value%\"}"
      ;;
    \'*\')
      value="${value#\'}"
      value="${value%\'}"
      ;;
  esac
  printf '%s' "$value"
}

# Umgebung vor .env vor Standard - wie die Anwendung (.env.example nennt diese Werte auch fuer dieses Skript).
BACKUP_DIR="${BACKUP_DIR:-$(read_env_value BACKUP_DIR)}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-$(read_env_value BACKUP_KEEP_DAYS)}"
KEEP_DAYS="${KEEP_DAYS:-14}"
KEEP_MIN="${BACKUP_KEEP_MIN:-$(read_env_value BACKUP_KEEP_MIN)}"
KEEP_MIN="${KEEP_MIN:-7}"

case "$KEEP_DAYS" in '' | *[!0-9]*) die "BACKUP_KEEP_DAYS muss eine ganze Zahl sein." ;; esac
case "$KEEP_MIN" in '' | *[!0-9]*) die "BACKUP_KEEP_MIN muss eine ganze Zahl sein." ;; esac

is_postgres_url() {
  case "$1" in
    postgres://* | postgresql://*) return 0 ;;
    *) return 1 ;;
  esac
}

# Zerlegt die Verbindungsadresse in PG*-Variablen, damit das Passwort nicht in der Prozessliste erscheint.
export_pg_env() {
  command -v node >/dev/null 2>&1 || die "node wird benoetigt, um DATABASE_URL zu zerlegen."
  local parsed
  parsed="$(
    DATABASE_URL="$1" node -e '
      const u = new URL(process.env.DATABASE_URL);
      const d = (s) => decodeURIComponent(s);
      const parts = [
        u.hostname.replace(/^\[|\]$/g, ""),
        u.port || "5432",
        d(u.username),
        d(u.password),
        d(u.pathname.replace(/^\//, "")),
        u.searchParams.get("sslmode") || "-",
      ];
      if (parts.some((p) => /[\r\n]/.test(p))) process.exit(2);
      process.stdout.write(parts.join("\n") + "\n");
    '
  )" || die "DATABASE_URL ist keine gueltige Adresse."
  local sslmode
  {
    IFS= read -r PGHOST
    IFS= read -r PGPORT
    IFS= read -r PGUSER
    IFS= read -r PGPASSWORD
    IFS= read -r PGDATABASE
    IFS= read -r sslmode
  } <<<"$parsed"
  export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE
  if [ "$sslmode" != "-" ]; then
    export PGSSLMODE="$sslmode"
  fi
}

compose_db_running() {
  command -v docker >/dev/null 2>&1 || return 1
  [ -f "$ROOT/docker-compose.yml" ] || return 1
  [ -n "$(docker compose ps -q db 2>/dev/null)" ]
}

shop_is_running() {
  command -v node >/dev/null 2>&1 || die "node wird benoetigt, um zu pruefen, ob der Shop gestoppt ist."
  node "$ROOT/scripts/healthcheck.mjs" --quiet --alive
}

# GNU tar haelt "C:..." fuer einen entfernten Rechner; --force-local schaltet das ab (Windows/Git Bash).
tar_local() {
  if tar --version 2>/dev/null | grep -q "GNU tar"; then
    tar --force-local "$@"
  else
    tar "$@"
  fi
}

# Loescht Sicherungen, die aelter als KEEP_DAYS sind - die neuesten KEEP_MIN bleiben immer erhalten.
rotate() {
  local pattern="$1" count=0 file
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    count=$((count + 1))
    if [ "$count" -le "$KEEP_MIN" ]; then
      continue
    fi
    if [ -n "$(find "$file" -maxdepth 0 -type f -mtime "+$KEEP_DAYS" -print 2>/dev/null)" ]; then
      rm -f -- "$file" "$file.sha256"
      info "Alte Sicherung geloescht: $(basename "$file")"
    fi
  done < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name "$pattern" -print 2>/dev/null | sort -r)
}

write_checksum() {
  local file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$(dirname "$file")" && sha256sum "$(basename "$file")" >"$(basename "$file").sha256")
  fi
}

DATABASE_URL="${DATABASE_URL:-$(read_env_value DATABASE_URL)}"

if [ "$MODE" = "auto" ]; then
  if is_postgres_url "$DATABASE_URL"; then
    MODE="postgres"
  elif compose_db_running; then
    MODE="docker"
  else
    MODE="pglite"
  fi
  info "Sicherungsart (automatisch erkannt): $MODE"
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
TMP=""
cleanup() {
  if [ -n "$TMP" ] && [ -f "$TMP" ]; then
    rm -f -- "$TMP"
  fi
}
trap cleanup EXIT

case "$MODE" in
  postgres)
    is_postgres_url "$DATABASE_URL" || die "DATABASE_URL (Umgebung oder $ENV_FILE) ist keine postgres://-Adresse."
    command -v pg_dump >/dev/null 2>&1 || die "pg_dump fehlt (Paket postgresql-client in der Version des Servers installieren)."
    export_pg_env "$DATABASE_URL"
    TARGET="$BACKUP_DIR/shop-db-$STAMP.dump"
    TMP="$TARGET.partial"
    pg_dump --format=custom --no-owner --no-privileges --file="$TMP"
    if command -v pg_restore >/dev/null 2>&1; then
      pg_restore --list "$TMP" >/dev/null || die "Die Sicherung ist nicht lesbar."
    fi
    PATTERN="shop-db-*.dump"
    ;;
  docker)
    command -v docker >/dev/null 2>&1 || die "docker fehlt."
    compose_db_running || die "Der Compose-Dienst db laeuft nicht (docker compose up -d db)."
    TARGET="$BACKUP_DIR/shop-db-$STAMP.dump"
    TMP="$TARGET.partial"
    # shellcheck disable=SC2016  # die Variablen werden bewusst erst im Container aufgeloest
    docker compose exec -T db sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-privileges' >"$TMP"
    docker compose exec -T db pg_restore --list <"$TMP" >/dev/null || die "Die Sicherung ist nicht lesbar."
    PATTERN="shop-db-*.dump"
    ;;
  pglite)
    [ -d "$PGLITE_DIR" ] || die "Datenverzeichnis $PGLITE_DIR nicht gefunden."
    if shop_is_running; then
      die "Der Shop laeuft noch. Shop (und Worker) erst beenden, dann sichern."
    fi
    TARGET="$BACKUP_DIR/shop-pglite-$STAMP.tar.gz"
    TMP="$TARGET.partial"
    tar_local -czf "$TMP" -C "$(dirname "$PGLITE_DIR")" "$(basename "$PGLITE_DIR")"
    tar_local -tzf "$TMP" >/dev/null || die "Das Archiv ist nicht lesbar."
    PATTERN="shop-pglite-*.tar.gz"
    ;;
  -h | --help | help)
    sed -n '2,24p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
  *)
    die "Unbekannte Sicherungsart: $MODE (erlaubt: auto, postgres, docker, pglite)"
    ;;
esac

[ -s "$TMP" ] || die "Die Sicherung ist leer."
mv -- "$TMP" "$TARGET"
TMP=""
write_checksum "$TARGET"
info "Sicherung geschrieben: $TARGET ($(du -h "$TARGET" | cut -f1))"

rotate "$PATTERN"
