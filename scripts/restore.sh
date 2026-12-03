#!/usr/bin/env bash
#
# Wiederherstellung einer Sicherung aus scripts/backup.sh. UEBERSCHREIBT den aktuellen Datenbestand.
#
#   scripts/restore.sh <postgres|docker|pglite|pglite-dump|media-docker> <Sicherungsdatei> [--yes] [--no-backup]
#
#   postgres  spielt eine .dump-Datei in die Datenbank aus DATABASE_URL (Umgebung oder .env) ein.
#             Shop und Worker vorher stoppen (systemctl stop shop-app shop-worker).
#   docker    spielt eine .dump-Datei in den Compose-Dienst "db" ein. Das Skript stoppt app und worker selbst;
#             danach wieder starten mit: docker compose up -d
#   pglite    ersetzt das Verzeichnis .data durch den Inhalt einer .tar.gz-Sicherung. Shop und Worker
#             muessen gestoppt sein. Der bisherige Stand wird nach .data.vor-wiederherstellung-<Zeit> verschoben.
#   pglite-dump spielt eine Sicherung aus der Verwaltung bzw. dem Job backup.run ein (nexora-pglite-*.tar.gz,
#             Abzug des Datenverzeichnisses per PGlite.dumpDataDir). Ziel: PGLITE_DB_DIR (Standard <PGLITE_DIR>/pg,
#             also .data/pg). Der bisherige Stand wird nach <Ziel>.vor-wiederherstellung-<Zeit> verschoben.
#             Fuer einen Wiederherstellungstest ein anderes Ziel waehlen (PGLITE_DIR=/tmp/test/.data); dann darf
#             der Shop weiterlaufen.
#   media-docker spielt die Bilder der Medienbibliothek aus einer Dateisicherung (nexora-files-*.tar.gz, auch im
#             Ordner einer Vollsicherung nexora-full-*) in das Volume "media" des Compose-Dienstes "app" ein.
#             Vorhandene Bilder bleiben erhalten, gleichnamige werden ersetzt (die Namen sind zufaellig und eindeutig).
#             Der Shop darf dabei weiterlaufen.
#
#   --yes        keine Rueckfrage (fuer Uebungen und Automatisierung)
#   --no-backup  postgres/docker: keine Sicherung des aktuellen Standes vor dem Leeren der Datenbank
#
# Umgebungsvariablen: ENV_FILE (Standard <Projekt>/.env), PGLITE_DIR (Standard <Projekt>/.data),
#                     BACKUP_DIR (Zielordner der Sicherung vor dem Einspielen, Standard <Projekt>/backups)
#
# postgres/docker: Die Datenbank wird VOLLSTAENDIG ERSETZT. Vor dem Einspielen werden die Schemata public und
# drizzle geloescht - auch Tabellen, Spalten und Typen, die eine neuere Migration seit der Sicherung angelegt
# hat (ein blosses pg_restore --clean liesse sie stehen und die anschliessende Migration scheiterte mit
# "already exists"). Direkt davor schreibt das Skript eine Sicherung des aktuellen Standes
# (scripts/backup.sh, ohne Rotation) nach BACKUP_DIR; --no-backup unterdrueckt das.
#
# Die Sicherung muss zum Programmstand passen: zuerst dieselbe oder eine neuere Version der Anwendung
# bereitstellen, dann wiederherstellen, danach Migrationen laufen lassen (docs/INSTALLATION.md). Die Migration
# wendet dann genau die Migrationen an, die der Sicherung gegenueber dem Programmstand fehlen.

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

MODE="${1:-}"
FILE="${2:-}"
ASSUME_YES="no"
PRE_BACKUP="yes"

case "$MODE" in
  -h | --help | help | '')
    sed -n '2,37p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    [ -n "$MODE" ] && exit 0
    exit 1
    ;;
esac

if [ "$#" -gt 2 ]; then
  for opt in "${@:3}"; do
    case "$opt" in
      --yes) ASSUME_YES="yes" ;;
      --no-backup) PRE_BACKUP="no" ;;
      *) die "Unbekannte Option: $opt (erlaubt: --yes, --no-backup)" ;;
    esac
  done
fi

[ -n "$FILE" ] || die "Sicherungsdatei fehlt. Aufruf: scripts/restore.sh <postgres|docker|pglite|pglite-dump|media-docker> <Datei> [--yes] [--no-backup]"
[ -f "$FILE" ] || die "Datei nicht gefunden: $FILE"
[ -s "$FILE" ] || die "Die Datei ist leer: $FILE"
# Absoluter Pfad, bevor das Verzeichnis gewechselt wird.
FILE="$(cd "$(dirname "$FILE")" && pwd)/$(basename "$FILE")"
cd "$ROOT"

ENV_FILE="${ENV_FILE:-$ROOT/.env}"
PGLITE_DIR="${PGLITE_DIR:-$ROOT/.data}"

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

# Zielordner der Vorab-Sicherung wie in scripts/backup.sh: Umgebung vor .env vor <Projekt>/backups.
BACKUP_DIR="${BACKUP_DIR:-$(read_env_value BACKUP_DIR)}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"

# Normalisiert einen Pfad (relativ zum Projekt, "." und ".." aufgeloest, ohne Schraegstrich am Ende,
# Verknuepfungen aufgeloest, soweit der Ordner existiert), damit verschieden geschriebene Pfade vergleichbar sind.
normalize_path() {
  local p="$1" out="" part
  case "$p" in /* | [A-Za-z]:*) ;; *) p="$ROOT/$p" ;; esac
  if [ -d "$p" ]; then
    (cd "$p" && pwd -P)
    return 0
  fi
  local IFS='/'
  local prefix=""
  case "$p" in [A-Za-z]:*) prefix="${p%%:*}:"; p="${p#*:}" ;; esac
  for part in $p; do
    case "$part" in
      '' | .) ;;
      ..) out="${out%/*}" ;;
      *) out="$out/$part" ;;
    esac
  done
  local parent="${out%/*}"
  if [ -z "$prefix" ] && [ -n "$parent" ] && [ -d "$parent" ]; then
    printf '%s/%s' "$(cd "$parent" && pwd -P)" "${out##*/}"
  else
    printf '%s%s' "$prefix" "${out:-/}"
  fi
}

# Datenverzeichnis der eingebetteten Datenbank, das der Shop verwendet (wie src/db/index.ts:
# DATABASE_URL=pglite:<Pfad>, sonst <Projekt>/.data/pg). Leer, wenn der Shop PostgreSQL oder "memory" nutzt.
live_pglite_dir() {
  local url="${DATABASE_URL:-$(read_env_value DATABASE_URL)}"
  case "$url" in
    '') printf '%s' "$ROOT/.data/pg" ;;
    pglite:memory) ;;
    pglite:*) printf '%s' "${url#pglite:}" ;;
  esac
}

is_postgres_url() {
  case "$1" in
    postgres://* | postgresql://*) return 0 ;;
    *) return 1 ;;
  esac
}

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

shop_is_running() {
  command -v node >/dev/null 2>&1 || die "node wird benoetigt, um zu pruefen, ob der Shop gestoppt ist."
  node "$ROOT/scripts/healthcheck.mjs" --quiet --alive
}

tar_local() {
  if tar --version 2>/dev/null | grep -q "GNU tar"; then
    tar --force-local "$@"
  else
    tar "$@"
  fi
}

verify_checksum() {
  if [ -f "$FILE.sha256" ] && command -v sha256sum >/dev/null 2>&1; then
    (cd "$(dirname "$FILE")" && sha256sum --check --status "$(basename "$FILE").sha256") ||
      die "Die Pruefsumme stimmt nicht - die Sicherungsdatei ist beschaedigt oder veraendert."
    info "Pruefsumme stimmt."
  fi
}

confirm() {
  [ "$ASSUME_YES" = "yes" ] && return 0
  [ -t 0 ] || die "Keine Rueckfrage moeglich (kein Terminal). Mit --yes bestaetigen."
  info ""
  info "ACHTUNG: Der aktuelle Datenbestand ($1) wird durch die Sicherung ersetzt:"
  info "  $FILE"
  case "$MODE" in
    postgres | docker)
      info "Die Datenbank wird dafuer vollstaendig geleert (Schemata public und drizzle), einschliesslich aller"
      info "Tabellen und Spalten, die seit der Sicherung durch Migrationen hinzugekommen sind."
      if [ "$PRE_BACKUP" = "yes" ]; then
        info "Vorher wird der aktuelle Stand nach $BACKUP_DIR gesichert."
      else
        info "Es wird KEINE Sicherung des aktuellen Standes geschrieben (--no-backup)."
      fi
      ;;
  esac
  printf 'Zum Fortfahren WIEDERHERSTELLEN eingeben: '
  local answer=""
  IFS= read -r answer
  [ "$answer" = "WIEDERHERSTELLEN" ] || die "Abgebrochen."
}

# Sichert den aktuellen Stand, bevor die Datenbank geleert wird. Die Rotation von backup.sh bleibt dabei aus,
# damit nicht ausgerechnet die Sicherung geloescht wird, die gleich eingespielt werden soll.
pre_restore_backup() {
  [ "$PRE_BACKUP" = "yes" ] || return 0
  info "Sichere den aktuellen Stand, bevor die Datenbank geleert wird ..."
  BACKUP_DIR="$BACKUP_DIR" BACKUP_KEEP_DAYS=36500 ENV_FILE="$ENV_FILE" DATABASE_URL="${DATABASE_URL:-}" bash "$ROOT/scripts/backup.sh" "$1" ||
    die "Die Sicherung des aktuellen Standes ist fehlgeschlagen; die Datenbank wurde nicht veraendert. (Ohne Sicherung: --no-backup)"
}

# docker: Nach "docker compose stop app worker" und vor dem Leeren der Datenbank startet ein Abbruch (z. B. eine
# fehlgeschlagene Vorab-Sicherung) app und worker wieder - sonst bliebe der Shop unbemerkt offline.
restart_services_on_abort() {
  info "Abbruch vor dem Leeren der Datenbank: starte app und worker wieder ..."
  docker compose start app worker || printf 'FEHLER: app und worker konnten nicht gestartet werden: docker compose up -d\n' >&2
}

# SQL, das die Datenbank vollstaendig leert. Das Schema drizzle (Migrationstabelle) muss mit zurueckgesetzt
# werden, sonst passen Migrationsstand und Tabellen nach dem Einspielen nicht zusammen.
RESET_SQL='DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;'
# Kein --clean: Die Datenbank ist zu diesem Zeitpunkt leer; --clean liesse Objekte stehen, die der Dump nicht kennt.
RESTORE_ARGS=(--no-owner --no-privileges --single-transaction --exit-on-error)

case "$MODE" in
  postgres)
    DATABASE_URL="${DATABASE_URL:-$(read_env_value DATABASE_URL)}"
    is_postgres_url "$DATABASE_URL" || die "DATABASE_URL (Umgebung oder $ENV_FILE) ist keine postgres://-Adresse."
    command -v pg_restore >/dev/null 2>&1 || die "pg_restore fehlt (Paket postgresql-client installieren)."
    command -v psql >/dev/null 2>&1 || die "psql fehlt (Paket postgresql-client installieren)."
    verify_checksum
    pg_restore --list "$FILE" >/dev/null || die "Die Sicherung ist nicht lesbar (kein pg_dump-Archiv?)."
    if shop_is_running; then
      die "Der Shop laeuft noch. Erst stoppen: systemctl stop shop-app shop-worker"
    fi
    export_pg_env "$DATABASE_URL"
    confirm "Datenbank $PGDATABASE auf $PGHOST"
    pre_restore_backup postgres
    info "Leere die Datenbank $PGDATABASE ..."
    psql -v ON_ERROR_STOP=1 --quiet --dbname="$PGDATABASE" -c "$RESET_SQL" >/dev/null ||
      die "Die Datenbank konnte nicht geleert werden (Rechte des Datenbankbenutzers pruefen)."
    pg_restore "${RESTORE_ARGS[@]}" --dbname="$PGDATABASE" "$FILE" ||
      die "pg_restore ist fehlgeschlagen. Die Datenbank ist jetzt LEER - die Sicherung von eben oder eine andere einspielen."
    info "Wiederhergestellt. Jetzt Migrationen anwenden und die Dienste starten (docs/INSTALLATION.md)."
    ;;
  docker)
    command -v docker >/dev/null 2>&1 || die "docker fehlt."
    [ -n "$(docker compose ps -q db 2>/dev/null)" ] || die "Der Compose-Dienst db laeuft nicht (docker compose up -d db)."
    verify_checksum
    docker compose exec -T db pg_restore --list <"$FILE" >/dev/null || die "Die Sicherung ist nicht lesbar (kein pg_dump-Archiv?)."
    confirm "PostgreSQL im Compose-Dienst db"
    trap restart_services_on_abort EXIT
    info "Stoppe app und worker ..."
    docker compose stop app worker
    pre_restore_backup docker
    # Ab hier bleiben die Dienste bei einem Fehler gestoppt: die Datenbank ist dann leer bzw. unvollstaendig.
    trap - EXIT
    info "Leere die Datenbank im Dienst db ..."
    # shellcheck disable=SC2016  # die Variablen werden bewusst erst im Container aufgeloest
    docker compose exec -T -e RESET_SQL="$RESET_SQL" db sh -c 'exec psql -v ON_ERROR_STOP=1 --quiet -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$RESET_SQL"' >/dev/null ||
      die "Die Datenbank konnte nicht geleert werden."
    # shellcheck disable=SC2016
    docker compose exec -T db sh -c 'exec pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges --single-transaction --exit-on-error' <"$FILE" ||
      die "pg_restore ist fehlgeschlagen. Die Datenbank ist jetzt LEER - die Sicherung von eben oder eine andere einspielen."
    info "Wiederhergestellt. Jetzt starten mit: docker compose up -d (die Migration wendet fehlende Migrationen auf die Sicherung an)"
    ;;
  pglite)
    verify_checksum
    tar_local -tzf "$FILE" >/dev/null || die "Das Archiv ist nicht lesbar."
    NAME="$(basename "$PGLITE_DIR")"
    PARENT="$(dirname "$PGLITE_DIR")"
    # sed liest das ganze Archivverzeichnis (kein SIGPIPE unter "pipefail" wie bei head).
    FIRST="$(tar_local -tzf "$FILE" | sed -n "1p")"
    case "$FIRST" in
      "$NAME" | "$NAME"/*) ;;
      *) die "Das Archiv enthaelt nicht das Verzeichnis $NAME (gefunden: $FIRST)." ;;
    esac
    if shop_is_running; then
      die "Der Shop laeuft noch. Shop (und Worker) erst beenden."
    fi
    confirm "eingebettete Datenbank in $PGLITE_DIR"
    if [ -e "$PGLITE_DIR" ]; then
      ASIDE="$PGLITE_DIR.vor-wiederherstellung-$(date +%Y%m%d-%H%M%S)"
      mv -- "$PGLITE_DIR" "$ASIDE"
      info "Bisheriger Stand verschoben nach: $ASIDE"
    fi
    mkdir -p "$PARENT"
    tar_local -xzf "$FILE" -C "$PARENT"
    info "Wiederhergestellt nach $PGLITE_DIR. Der Shop kann wieder gestartet werden."
    ;;
  pglite-dump)
    verify_checksum
    tar_local -tzf "$FILE" >/dev/null || die "Das Archiv ist nicht lesbar."
    # Ein Abzug von PGlite enthaelt das Datenverzeichnis selbst (PG_VERSION, base/, global/ ...).
    # grep -c liest die ganze Liste (grep -q braeche ab; tar endete dann unter "pipefail" mit SIGPIPE).
    [ "$(tar_local -tzf "$FILE" 2>/dev/null | grep -Ec '(^|/)PG_VERSION$')" -gt 0 ] || die "Das Archiv ist kein Abzug der eingebetteten Datenbank (PG_VERSION fehlt)."
    TARGET_DIR="${PGLITE_DB_DIR:-$PGLITE_DIR/pg}"
    TARGET_DIR="$(normalize_path "$TARGET_DIR")"
    # Nur das Datenverzeichnis des laufenden Shops ist gefaehrdet; ein Testziel darf neben dem Shop entstehen.
    # Verglichen werden normalisierte Pfade (./.data/pg, .data/pg/, Verknuepfungen, DATABASE_URL=pglite:<Pfad>).
    LIVE_DIR="$(live_pglite_dir)"
    PROTECTED=0
    for candidate in "$ROOT/.data/pg" "$LIVE_DIR"; do
      [ -n "$candidate" ] || continue
      [ "$TARGET_DIR" = "$(normalize_path "$candidate")" ] && PROTECTED=1
    done
    if [ "$PROTECTED" = "1" ] && shop_is_running; then
      die "Der Shop laeuft noch. Shop (und Worker) erst beenden."
    fi
    confirm "eingebettete Datenbank in $TARGET_DIR"
    if [ -e "$TARGET_DIR" ]; then
      ASIDE="$TARGET_DIR.vor-wiederherstellung-$(date +%Y%m%d-%H%M%S)"
      mv -- "$TARGET_DIR" "$ASIDE"
      info "Bisheriger Stand verschoben nach: $ASIDE"
    fi
    mkdir -p "$TARGET_DIR"
    tar_local -xzf "$FILE" -C "$TARGET_DIR"
    info "Wiederhergestellt nach $TARGET_DIR. Start mit DATABASE_URL=pglite:$TARGET_DIR (Standardziel: ohne DATABASE_URL)."
    ;;
  media-docker)
    verify_checksum
    tar_local -tzf "$FILE" >/dev/null || die "Das Archiv ist nicht lesbar."
    # grep -c liest die ganze Liste (grep -q braeche ab; tar endete dann unter "pipefail" mit SIGPIPE).
    COUNT="$(tar_local -tzf "$FILE" 2>/dev/null | grep -Ec '^media/[a-f0-9]{32}[.]webp$' || true)"
    [ "${COUNT:-0}" -gt 0 ] || die "Das Archiv enthaelt keine Bilder der Medienbibliothek (Ordner media/)."
    docker compose ps --services --status running 2>/dev/null | grep -qx app || die "Der Compose-Dienst app laeuft nicht (docker compose up -d)."
    confirm "$COUNT Bild(er) der Medienbibliothek im Volume media"
    # Nur Eintraege unter media/ entpacken; als Benutzer node, dem das Volume gehoert.
    docker compose exec -T -u node app tar -xzf - -C /app media <"$FILE"
    info "Wiederhergestellt: $COUNT Bild(er) in /app/media (Volume media)."
    ;;
  *)
    die "Unbekannte Art: $MODE (erlaubt: postgres, docker, pglite, pglite-dump, media-docker)"
    ;;
esac
