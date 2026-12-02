# syntax=docker/dockerfile:1
#
# Mehrstufiges Image fuer Shop, Worker und Wartungsbefehle (Migration, Setup, Admin-Anlage).
# HINWEIS: Auf dem Entwicklungsrechner gab es kein Docker. Dieses Dockerfile ist bis zum ersten
# Lauf auf einem Rechner mit Docker ungeprueft - Pruefliste in docs/INSTALLATION.md, Variante B.
#
# Node 24 (LTS) entspricht der Version, mit der entwickelt und getestet wurde.
ARG NODE_IMAGE=node:24-bookworm-slim

# ---------- deps: alle Abhaengigkeiten (inkl. Entwicklungswerkzeuge fuer den Bau) ----------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---------- build: Next.js (standalone) bauen und Betriebsskripte buendeln ----------
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Der Bau braucht keine Geheimnisse und keine Datenbank; .env-Dateien sind per .dockerignore ausgeschlossen.
RUN npm run build
# scripts/*.ts -> .next/ops/*.mjs (laufen im Runner mit reinem "node", siehe deploy/docker/bundle-scripts.mjs)
RUN node deploy/docker/bundle-scripts.mjs .next/ops

# ---------- runner: nur das Noetige, nicht-root ----------
FROM ${NODE_IMAGE} AS runner
WORKDIR /app
# Hauptversion von pg_dump fuer die Sicherung aus der Anwendung (Job backup.run); muss zur Version des
# Datenbankservers passen (docker-compose.yml: postgres:17). Bezugsquelle: offizielles PostgreSQL-Paketarchiv
# (apt.postgresql.org) - Debian bookworm selbst liefert nur Version 15.
ARG PG_CLIENT_MAJOR=17
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    BACKUP_DIR=/app/backups

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl gnupg; \
    install -d /usr/share/postgresql-common/pgdg; \
    curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc; \
    echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends "postgresql-client-${PG_CLIENT_MAJOR}"; \
    apt-get purge -y --auto-remove curl gnupg; \
    rm -rf /var/lib/apt/lists/*; \
    pg_dump --version

# standalone enthaelt server.js und ein minimales node_modules (u. a. pg, PGlite, pdf-lib, nodemailer, sharp).
COPY --from=build --chown=node:node /app/.next/standalone ./
# Statische Dateien und public kopiert Next nicht selbst in den standalone-Ordner.
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# Migrationen (runMigrations liest ./drizzle relativ zum Arbeitsverzeichnis).
COPY --from=build --chown=node:node /app/drizzle ./drizzle
# Gebuendelte Betriebsskripte: ops/migrate.mjs, ops/setup.mjs, ops/worker.mjs, ops/create-admin.mjs
COPY --from=build --chown=node:node /app/.next/ops ./ops
COPY --from=build --chown=node:node /app/scripts/healthcheck.mjs ./ops/healthcheck.mjs
# Zwischenspeicher der Bildoptimierung (muss fuer den Benutzer node beschreibbar sein).
RUN mkdir -p .next/cache && chown node:node .next/cache
# Zielordner der Sicherungen (in docker-compose.yml als Volume "backups" eingebunden; das Volume erbt diese Rechte).
RUN mkdir -p /app/backups && chown node:node /app/backups && chmod 700 /app/backups
# Medienbibliothek (in docker-compose.yml als Volume "media" eingebunden; das Volume erbt diese Rechte).
RUN mkdir -p /app/media && chown node:node /app/media

# Commit des Programmstands fuer den Systemstatus der Verwaltung (leer = "unbekannt"). Bewusst spaet im Ablauf,
# damit ein neuer Commit die zwischengespeicherten Schichten davor nicht ungueltig macht.
ARG GIT_COMMIT=""
ENV NEXORA_COMMIT=${GIT_COMMIT}

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "ops/healthcheck.mjs"]

CMD ["node", "server.js"]
