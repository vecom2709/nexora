#!/usr/bin/env bash
#
# NEXORA - Ein-Kommando-Installation fuer den Produktivbetrieb unter Linux mit Docker Compose.
#
#   bash install.sh [--domain shop.example.com] [--email admin@example.com] [--yes] [--skip-admin] [--check]
#
#   --check  Trockenlauf: prueft nur die Angaben und die (vorhandene) .env, ohne etwas zu schreiben, zu bauen
#            oder zu starten.
#
# Ablauf:
#   1. Pruefungen: Linux, Docker mit Compose-Plugin, openssl, freie Ports 80/443, DNS der Domain
#   2. .env aus .env.example erzeugen (APP_SECRET, CRON_SECRET, POSTGRES_PASSWORD zufaellig; APP_URL https://<Domain>);
#      eine vorhandene .env bleibt unveraendert
#   3. docker compose build && docker compose up -d   (der Dienst "migrate" wendet Migrationen an und legt Grunddaten an)
#   4. Healthcheck abwarten
#   5. Eigentuemerkonto anlegen (interaktiv; ohne Terminal: ADMIN_EMAIL und ADMIN_PASSWORD setzen)
#   6. Hinweise zu HTTPS, Domain, Sicherung und Neustart
#
# Es wird nichts gekauft, kein Vertrag geschlossen und keine LIVE-Zahlung freigeschaltet. Stripe, SMTP und Telegram
# bleiben "nicht verbunden", bis die Zugangsdaten in der .env stehen. Alle Dienste starten nach einem Absturz oder
# Neustart des Servers automatisch neu (restart: unless-stopped in docker-compose.yml).

set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

DOMAIN=""
ACME_MAIL=""
ASSUME_YES="no"
SKIP_ADMIN="no"

die() {
  printf '\nFEHLER: %s\n' "$*" >&2
  exit 1
}
step() { printf '\n==> %s\n' "$*"; }
ok() { printf '    %s\n' "$*"; }
note() { printf '    HINWEIS: %s\n' "$*"; }

usage() {
  sed -n '2,22p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}
CHECK_ONLY="no"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --domain)
      [ "$#" -ge 2 ] || die "--domain braucht einen Wert."
      DOMAIN="$2"
      shift 2
      ;;
    --email)
      [ "$#" -ge 2 ] || die "--email braucht einen Wert."
      ACME_MAIL="$2"
      shift 2
      ;;
    --yes) ASSUME_YES="yes"; shift ;;
    --skip-admin) SKIP_ADMIN="yes"; shift ;;
    --check) CHECK_ONLY="yes"; shift ;;
    -h | --help) usage; exit 0 ;;
    *) die "Unbekannte Option: $1 (siehe --help)" ;;
  esac
done

ask() {
  # ask <Frage> <Variablenname>
  local answer=""
  [ -t 0 ] || die "Keine Rueckfrage moeglich (kein Terminal). Werte mit --domain und --email uebergeben."
  printf '%s ' "$1"
  IFS= read -r answer
  printf -v "$2" '%s' "$answer"
}

valid_domain() {
  printf '%s' "$1" | grep -Eq '^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$'
}

valid_email() {
  printf '%s' "$1" | grep -Eq '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
}

# Liest den letzten Wert eines Schluessels aus der .env (ohne die Datei auszufuehren).
read_env_value() {
  local key="$1" line value=""
  [ -f .env ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in "$key="*) value="${line#*=}" ;; esac
  done <.env
  printf '%s' "$value"
}

random_b64url() { openssl rand -base64 "$1" | tr -d '\n=' | tr '+/' '-_'; }
random_alnum() { openssl rand -hex "$1"; }

# Domain wie in der .env: Kleinschreibung, ohne http(s):// und ohne Pfad.
normalize_domain() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed 's#^https\{0,1\}://##; s#/.*$##'
}

# Projektname von Docker Compose: COMPOSE_PROJECT_NAME, sonst "name:" in docker-compose.yml, sonst der Ordnername.
# (docker compose config geht hier nicht: ohne .env bricht es an den Pflichtvariablen ab.)
compose_project_name() {
  local name="${COMPOSE_PROJECT_NAME:-}"
  if [ -z "$name" ] && [ -f docker-compose.yml ]; then
    name="$(sed -n 's/^name:[[:space:]]*["'\'']\{0,1\}\([A-Za-z0-9_-]*\).*$/\1/p' docker-compose.yml | sed -n '1p')"
  fi
  [ -n "$name" ] || name="$(basename "$ROOT" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')"
  printf '%s' "$name"
}

# Gibt den Namen des Datenbank-Volumes aus, wenn es schon existiert (sonst nichts).
existing_db_volume() {
  command -v docker >/dev/null 2>&1 || return 0
  docker volume ls -q \
    --filter "label=com.docker.compose.project=$(compose_project_name)" \
    --filter "label=com.docker.compose.volume=db-data" 2>/dev/null | sed -n '1p'
}

echo "NEXORA - Smart Shopping: Installation (Produktion, Docker Compose)"
[ "$CHECK_ONLY" = "yes" ] && echo "Trockenlauf (--check): es wird nichts geschrieben, gebaut oder gestartet."

# ---------------------------------------------------------------- 1. Pruefungen
if [ "$CHECK_ONLY" = "yes" ]; then
  [ -f docker-compose.yml ] || die "docker-compose.yml fehlt - bitte im Projektordner ausfuehren."
  [ -f .env.example ] || die ".env.example fehlt."
else
step "Pruefe das System"
[ "$(uname -s)" = "Linux" ] || die "Dieses Skript ist fuer Linux-Server gedacht. Unter Windows: install.ps1 (Entwicklung)."
command -v docker >/dev/null 2>&1 || die "Docker fehlt. Installation: https://docs.docker.com/engine/install/ (Docker Engine mit Compose-Plugin)."
docker compose version >/dev/null 2>&1 || die "Das Compose-Plugin fehlt (docker compose). Paket docker-compose-plugin installieren."
docker info >/dev/null 2>&1 || die "Docker laeuft nicht oder der Benutzer darf Docker nicht verwenden (Gruppe docker bzw. sudo)."
command -v openssl >/dev/null 2>&1 || die "openssl fehlt (wird fuer die Erzeugung der Geheimnisse gebraucht)."
[ -f docker-compose.yml ] || die "docker-compose.yml fehlt - bitte im Projektordner ausfuehren."
[ -f .env.example ] || die ".env.example fehlt."
ok "Docker $(docker version --format '{{.Server.Version}}' 2>/dev/null || echo '?'), $(docker compose version --short 2>/dev/null || echo 'Compose')"

if command -v ss >/dev/null 2>&1; then
  for port in 80 443; do
    if ss -ltnH "sport = :$port" 2>/dev/null | grep -q .; then
      if ! docker compose ps --services --status running 2>/dev/null | grep -qx caddy; then
        die "Port $port ist belegt. Caddy braucht 80 und 443 fuer HTTPS (anderen Webserver stoppen)."
      fi
    fi
  done
  ok "Ports 80 und 443 sind frei (oder von diesem Shop belegt)."
else
  note "ss nicht gefunden - freie Ports 80/443 bitte selbst pruefen."
fi
fi

# ---------------------------------------------------------------- 2. .env
step "Konfiguration (.env)"
if [ -f .env ]; then
  ok ".env vorhanden - bestehende Werte bleiben unveraendert."
  # Compose verwendet SHOP_DOMAIN/APP_URL aus der .env. Eine abweichende --domain wuerde nur angezeigt,
  # aber nicht verwendet (Caddy holte das Zertifikat weiter fuer die alte Domain).
  ENV_DOMAIN="$(normalize_domain "$(read_env_value SHOP_DOMAIN)")"
  [ -n "$ENV_DOMAIN" ] || die "SHOP_DOMAIN fehlt in der vorhandenen .env. Bitte ergaenzen."
  if [ -n "$DOMAIN" ] && [ "$(normalize_domain "$DOMAIN")" != "$ENV_DOMAIN" ]; then
    die "--domain $DOMAIN weicht von SHOP_DOMAIN=$ENV_DOMAIN in der vorhandenen .env ab. Fuer einen Domainwechsel SHOP_DOMAIN und APP_URL in der .env aendern, sonst --domain weglassen."
  fi
  DOMAIN="$ENV_DOMAIN"
  for key in APP_SECRET CRON_SECRET POSTGRES_PASSWORD ACME_EMAIL; do
    # Die .env NICHT neu erzeugen lassen: neue Geheimnisse passen nicht zur vorhandenen Datenbank.
    [ -n "$(read_env_value "$key")" ] || die "$key fehlt in der vorhandenen .env. Bitte den fehlenden Wert ergaenzen (vorhandene Werte nicht aendern)."
  done
  [ "$(read_env_value APP_SECRET | wc -c)" -ge 32 ] || die "APP_SECRET in der .env ist kuerzer als 32 Zeichen."
  if grep -qE '^NEXORA_COMMIT=[[:space:]]*$' .env; then
    note "Die leere Zeile NEXORA_COMMIT= in der .env ueberdeckt den Commit aus dem Build (Systemstatus zeigt 'unbekannt'). Zeile entfernen oder auskommentieren."
  fi
else
  # Ein vorhandenes Datenbank-Volume gehoert zu einer frueheren Installation: postgres ignoriert ein neues
  # POSTGRES_PASSWORD bei vorhandenem Datenverzeichnis, und mit einem neuen APP_SECRET lassen sich gespeicherte
  # 2FA-Geheimnisse und Zugangsdaten nicht mehr entschluesseln.
  OLD_VOLUME="$(existing_db_volume)"
  if [ -n "$OLD_VOLUME" ]; then
    die "Die .env fehlt, aber das Datenbank-Volume $OLD_VOLUME einer frueheren Installation existiert. Die alte .env (POSTGRES_PASSWORD, APP_SECRET, CRON_SECRET) aus der Sicherung wiederherstellen. Eine Neuinstallation ohne die alten Daten nur nach bewusstem 'docker compose down -v' (loescht die Datenbank)."
  fi
  [ -n "$DOMAIN" ] || ask "Domain des Shops (z. B. shop.example.com):" DOMAIN
  [ -n "$ACME_MAIL" ] || ask "E-Mail-Adresse fuer Let's Encrypt (Ablaufwarnungen der Zertifikate):" ACME_MAIL
  DOMAIN="$(normalize_domain "$DOMAIN")"
  valid_domain "$DOMAIN" || die "Ungueltige Domain: $DOMAIN"
  valid_email "$ACME_MAIL" || die "Ungueltige E-Mail-Adresse: $ACME_MAIL"
fi

if [ "$CHECK_ONLY" = "yes" ]; then
  ok "Angaben in Ordnung. Verwendete Domain: $DOMAIN"
  [ -f .env ] || ok "Die .env wuerde neu erzeugt (Geheimnisse zufaellig)."
  exit 0
fi

if [ ! -f .env ]; then
  tmp="$(mktemp .env.XXXXXX)"
  trap 'rm -f -- "$tmp"' EXIT
  # .env.example uebernehmen; Werte, die die Installation (bzw. das Image) setzt, werden ersetzt. NEXORA_COMMIT
  # kommt im Container aus dem Build-Argument GIT_COMMIT; eine Zeile in der .env wuerde ihn ueberdecken.
  grep -vE '^(APP_URL|APP_SECRET|CRON_SECRET|TRUST_PROXY|DATABASE_URL|NEXORA_COMMIT|BACKUP_DIR|NEXORA_FILES_DIR)=' .env.example >"$tmp"
  {
    echo ""
    echo "# --- Von install.sh erzeugt ($(date -u +%Y-%m-%d)) ---"
    echo "APP_URL=https://$DOMAIN"
    echo "APP_SECRET=$(random_b64url 48)"
    echo "CRON_SECRET=$(random_alnum 24)"
    echo "# Hinter Caddy (Reverse Proxy) - die Weiterleitungs-Header sind vertrauenswuerdig."
    echo "TRUST_PROXY=true"
    echo "# DATABASE_URL setzt docker-compose.yml (PostgreSQL im Dienst db)."
    echo "SHOP_DOMAIN=$DOMAIN"
    echo "ACME_EMAIL=$ACME_MAIL"
    echo "# Nur Buchstaben und Ziffern (wird unveraendert in die Datenbankadresse eingesetzt)."
    echo "POSTGRES_PASSWORD=$(random_alnum 24)"
  } >>"$tmp"
  chmod 600 "$tmp"
  mv -- "$tmp" .env
  trap - EXIT
  ok ".env erzeugt (Rechte 600). Geheimnisse wurden zufaellig erzeugt und werden nicht angezeigt."
fi

if command -v getent >/dev/null 2>&1; then
  if getent ahosts "$DOMAIN" >/dev/null 2>&1; then
    ok "DNS: $DOMAIN wird aufgeloest ($(getent ahosts "$DOMAIN" | awk 'NR==1{print $1}'))."
  else
    note "DNS: $DOMAIN wird (noch) nicht aufgeloest. Einen A/AAAA-Eintrag auf diesen Server setzen - ohne ihn erhaelt Caddy kein Zertifikat."
  fi
fi

if [ "$ASSUME_YES" != "yes" ] && [ -t 0 ]; then
  printf '\n    Shop fuer https://%s bauen und starten? [j/N] ' "$DOMAIN"
  answer=""
  IFS= read -r answer
  case "$answer" in j | J | ja | Ja | y | Y | yes) ;; *) die "Abgebrochen." ;; esac
fi

# ---------------------------------------------------------------- 3. Bauen und starten
step "Baue das Image (docker compose build) - beim ersten Mal einige Minuten"
docker compose build

step "Starte Datenbank, Migration, Shop, Worker und Caddy (docker compose up -d)"
docker compose up -d
ok "Gestartet. Migrationen und Grunddaten laufen im Dienst migrate (Protokoll: docker compose logs migrate)."

# ---------------------------------------------------------------- 4. Healthcheck
step "Warte auf den Healthcheck"
healthy="no"
for attempt in $(seq 1 60); do
  if docker compose exec -T app node ops/healthcheck.mjs --quiet >/dev/null 2>&1; then
    healthy="yes"
    ok "Der Shop antwortet (Versuch $attempt)."
    break
  fi
  sleep 3
done
if [ "$healthy" != "yes" ]; then
  docker compose ps
  die "Der Shop wurde nicht gesund. Protokolle: docker compose logs --tail 200 app migrate db"
fi
docker compose ps --services --status running | grep -qx worker || note "Der Worker laeuft nicht - Protokoll: docker compose logs worker"

# ---------------------------------------------------------------- 5. Eigentuemerkonto
if [ "$SKIP_ADMIN" = "yes" ]; then
  step "Eigentuemerkonto: uebersprungen (--skip-admin). Spaeter: docker compose run --rm app node ops/create-admin.mjs"
elif [ -n "${ADMIN_EMAIL:-}" ] && [ -n "${ADMIN_PASSWORD:-}" ]; then
  step "Lege das Eigentuemerkonto an (aus ADMIN_EMAIL/ADMIN_PASSWORD)"
  docker compose run --rm -T -e ADMIN_EMAIL -e ADMIN_PASSWORD app node ops/create-admin.mjs
elif [ -t 0 ]; then
  step "Lege das Eigentuemerkonto an (Passwort mindestens 12 Zeichen, wird nicht angezeigt)"
  docker compose run --rm app node ops/create-admin.mjs
else
  step "Eigentuemerkonto"
  note "Kein Terminal: spaeter mit 'docker compose run --rm app node ops/create-admin.mjs' anlegen."
fi

# ---------------------------------------------------------------- 6. Hinweise
step "Fertig"
cat <<EOF
    Shop:         https://$DOMAIN
    Verwaltung:   https://$DOMAIN/admin  ->  Installation Center: /admin/setup

    HTTPS:        Caddy holt das Zertifikat automatisch, sobald $DOMAIN per DNS auf diesen Server zeigt und
                  die Ports 80 und 443 von aussen erreichbar sind (Firewall des Anbieters pruefen).
                  Pruefen: curl -fsS https://$DOMAIN/api/health
    Zugangsdaten: Stripe (zuerst Testschluessel), SMTP und Telegram in .env eintragen, dann:
                  docker compose up -d   (Container mit neuer Konfiguration neu starten)
    Neustart:     Alle Dienste haben restart: unless-stopped und starten nach Absturz oder Server-Neustart
                  automatisch, sofern der Docker-Dienst beim Booten startet (systemctl enable docker).
    Sicherung:    In der Verwaltung unter /admin/backups (taeglich automatisch ab 03:00 Uhr) und auf dem Host:
                  bash scripts/backup.sh docker   (z. B. taeglich per cron/systemd-Timer)
                  Die .env getrennt und verschluesselt aufbewahren - ohne APP_SECRET keine vollstaendige Wiederherstellung.
    Zwei-Faktor:  Nach der ersten Anmeldung unter /admin/settings/account einrichten.
EOF
