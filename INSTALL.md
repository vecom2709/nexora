# Installation – NEXORA

Kurzfassung der Installationswege. Die ausführliche Schritt-für-Schritt-Anleitung mit Prüfliste für den
ersten Docker-Lauf, Aktualisierung, Sicherung und Wiederherstellung steht in
[docs/INSTALLATION.md](docs/INSTALLATION.md).

| Weg | Für wen | Datenbank | Prüfstand |
|---|---|---|---|
| Windows, `install.ps1` | Entwicklung, Einrichtung, Testmodus | eingebettet (PGlite, Ordner `.data`) | Einzelschritte auf dem Entwicklungsrechner ausgeführt |
| Linux, `install.sh` mit Docker Compose | Produktivbetrieb (empfohlen) | PostgreSQL 17 im Container | **ungeprüft** – auf dem Entwicklungsrechner gab es kein Docker |
| Linux ohne Docker (systemd) | Produktivbetrieb auf einfachem VPS | PostgreSQL auf dem Server | **ungeprüft** – Vorlagen |
| ohne Docker mit PGlite | Ausprobieren auf einem Rechner | eingebettet | wie Windows |

Bei der Installation wird nichts gekauft, kein Vertrag geschlossen und keine LIVE-Zahlung freigeschaltet.
Stripe, SMTP und Telegram bleiben „nicht verbunden“, bis die Zugangsdaten in der `.env` stehen.

---

## Voraussetzungen

- **Node.js ≥ 22** (empfohlen 24 LTS) mit npm – für Windows und Linux ohne Docker (`package.json`, `engines`).
- **Docker Engine mit Compose-Plugin** und `openssl` – nur für `install.sh`.
- Produktivbetrieb: Server mit öffentlicher IP, Domain mit A/AAAA-Eintrag auf den Server, offene Ports 80 und 443.
- Optional für Sicherungsskripte unter Windows: Git Bash.

---

## 1. Windows – Ein-Kommando-Installation

Im Projektordner in PowerShell:

```
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Das Skript (`install.ps1`) prüft Node.js und npm, führt `npm ci` aus, legt `.env` aus `.env.example` an und
erzeugt `APP_SECRET` und `CRON_SECRET` (vorhandene Werte bleiben), führt `npm run setup` aus und legt
interaktiv das Eigentümerkonto an (`npm run admin:create`). Schalter: `-SkipInstall`, `-SkipAdmin`.

Danach starten:

```
npm run dev                                                        # Fenster 1: Shop und Verwaltung
powershell -ExecutionPolicy Bypass -File deploy\windows\cron-schleife.ps1   # Fenster 2: Automatisierung
```

Für einen Produktivbau statt `npm run dev`: `npm run build`, dann `npm start`.

> **Achtung, Abweichung im Skript:** `install.ps1` nennt am Ende `npm run worker` als zweites Fenster. Mit der
> eingebetteten Datenbank ist das **nicht** zulässig: Sie verträgt nur einen Prozess gleichzeitig, und es gibt
> keine Sperre gegen einen zweiten Zugriff ([docs/INSTALLATION.md](docs/INSTALLATION.md), Variante A).
> Stattdessen `deploy\windows\cron-schleife.ps1` verwenden – es ruft jede Minute `/api/cron` des laufenden
> Shops auf, die Arbeit läuft im Shop-Prozess. Ebenso bei laufendem Shop **nicht** `npm run setup`,
> `npm run db:migrate` oder `npm run admin:create` starten.

## 2. Linux – Ein-Kommando-Installation mit Docker

Projekt auf den Server kopieren (z. B. `/opt/shop`), dann im Projektordner:

```
bash install.sh --domain shop.example.com --email betreiber@example.com
```

Optionen: `--yes` (ohne Rückfrage), `--skip-admin`, `--help`. Ohne Terminal das Eigentümerkonto über
`ADMIN_EMAIL` und `ADMIN_PASSWORD` übergeben.

Das Skript prüft Linux, Docker, Compose, `openssl`, freie Ports 80/443 und die DNS-Auflösung der Domain, erzeugt
die `.env` (Rechte 600, zufällige `APP_SECRET`, `CRON_SECRET`, `POSTGRES_PASSWORD`, `TRUST_PROXY=true`,
`SHOP_DOMAIN`, `ACME_EMAIL`), führt `docker compose build` und `docker compose up -d` aus, wartet auf den
Healthcheck und legt den Eigentümer an.

> Wurde das Projekt von Windows kopiert: einmalig `sed -i 's/\r$//' install.sh scripts/*.sh deploy/systemd/* deploy/Caddyfile`.

## 3. Docker Compose von Hand

```
cp .env.example .env && chmod 600 .env
# APP_SECRET, CRON_SECRET eintragen; anfügen: SHOP_DOMAIN, ACME_EMAIL, POSTGRES_PASSWORD (nur Buchstaben/Ziffern)
docker compose build
docker compose up -d
docker compose run --rm app node ops/create-admin.mjs
docker compose exec app node ops/healthcheck.mjs
```

Dienste (`docker-compose.yml`): `db` (PostgreSQL 17, kein offener Port), `migrate` (Migrationen und
Grunddaten bei jedem Start), `app` (Shop), `worker` (Automatisierung), `caddy` (HTTPS). Alle Dauerdienste haben
`restart: unless-stopped`. Vor dem öffentlichen Betrieb die
[Prüfliste für den ersten Lauf](docs/INSTALLATION.md#prüfliste-für-den-ersten-lauf-mit-docker) abarbeiten.

## 4. Linux ohne Docker (systemd, PostgreSQL)

Ablauf in [docs/INSTALLATION.md](docs/INSTALLATION.md), Variante C. Wichtig: `scripts/migrate.ts` liest die
`.env` nicht selbst – deshalb dort die langen Befehle mit `node --env-file=.env --conditions=react-server
--import tsx scripts/migrate.ts` verwenden, nicht `npm run db:migrate`. Sonst entsteht still eine eingebettete
Datenbank unter `.data` statt PostgreSQL. Units: `deploy/systemd/shop-app.service`, `shop-worker.service`,
`shop-backup.service`, `shop-backup.timer`.

## 5. Ohne Docker mit PGlite (Ausprobieren)

`DATABASE_URL` in der `.env` leer lassen – dann nutzt der Shop die eingebettete Datenbank unter `.data/pg`
(`src/db/index.ts`).

```
npm ci
cp .env.example .env          # Windows: Copy-Item .env.example .env
# APP_SECRET und CRON_SECRET setzen:
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
npm run setup
npm run admin:create
npm run build
npm start
```

Automatisierung: unter Windows `deploy\windows\cron-schleife.ps1`. Unter Linux gibt es dafür kein mitgeliefertes
Skript; der Endpunkt `/api/cron` erwartet den Header `Authorization: Bearer <CRON_SECRET>` (`.env.example`) und
kann von einem beliebigen Zeitplaner minütlich aufgerufen werden – dieser Weg ist **nicht geprüft**.
Grenzen: kein HTTPS, ein Prozess, nicht für öffentlichen Verkauf; Daten lassen sich nicht automatisch nach
PostgreSQL übernehmen.

---

## Ersteinrichtung

1. Unter `/admin` mit dem Eigentümerkonto anmelden.
2. **Zwei-Faktor-Anmeldung** einrichten: `/admin/settings/account`.
3. **Installation Center** `/admin/setup` der Reihe nach abarbeiten (Unternehmensdaten, Steuern, Versand,
   Stripe-Test, E-Mail-Test, Limits). Einzelne Bereiche: `/admin/settings/company`, `/admin/settings/tax`,
   `/admin/shipping`, `/admin/settings/payment`, `/admin/settings/email`, `/admin/settings/control`.
4. Lieferant und Feed unter `/admin/suppliers`, Produkte prüfen unter `/admin/products` (ohne GPSR-Angaben
   bleiben Produkte gesperrt), Rechtstexte prüfen lassen ([docs/RECHTSTEXTE.md](docs/RECHTSTEXTE.md)).
5. Weitere Benutzer mit eigener Rolle unter `/admin/users` (siehe Rollen in [ARCHITECTURE.md](ARCHITECTURE.md)).

Die ausführliche Reihenfolge mit Begründung: [docs/INSTALLATION.md](docs/INSTALLATION.md#ersteinrichtung-in-der-verwaltung).

## Administrator anlegen

| Umgebung | Befehl |
|---|---|
| lokal / systemd | `npm run admin:create` (Shop vorher beenden, wenn PGlite) |
| Docker | `docker compose run --rm app node ops/create-admin.mjs` |
| ohne Rückfrage | `ADMIN_EMAIL=… ADMIN_PASSWORD=… npm run admin:create` |
| 2FA-Gerät verloren | `npm run admin:create -- --reset-2fa` bzw. Docker: `… ops/create-admin.mjs --reset-2fa` |

Das erste Konto erhält die Rolle `owner` (Eigentümer), solange keiner existiert; `-- --admin` erzwingt `admin`.
Passwort mindestens 12 Zeichen, Eingabe verdeckt.

## Stripe-Testmodus

1. Im Stripe-Dashboard den Testmodus wählen, Geheimschlüssel `sk_test_…` kopieren.
2. In der `.env`: `STRIPE_SECRET_KEY=sk_test_…`, `STRIPE_LIVE_MODE_CONFIRMED=false`.
3. Webhook: lokal `stripe listen --forward-to localhost:3000/api/stripe/webhook` (Stripe CLI), auf dem Server
   Endpunkt `https://<Domain>/api/stripe/webhook` mit den Ereignissen aus [docs/STRIPE.md](docs/STRIPE.md), 1.3.
4. `STRIPE_WEBHOOK_SECRET=whsec_…` eintragen, Shop neu starten.
5. Durchlauf mit Testkarten nach [docs/STRIPE.md](docs/STRIPE.md), Abschnitt 2.

Stand: Gegen das echte Stripe wurde noch nichts ausgeführt; der Testschlüssel fehlt. Live-Schaltung nur durch
den Betreiber ([SECURITY.md](SECURITY.md), [GO_LIVE_CHECKLIST.md](GO_LIVE_CHECKLIST.md)).

## HTTPS-Vorlagen (`deploy/`)

| Datei | Zweck |
|---|---|
| `deploy/Caddyfile` | HTTPS mit automatischem Zertifikat (Let's Encrypt), im Docker-Setup eingebunden; sperrt `/api/cron` von außen |
| `deploy/nginx.conf.example` | Vorlage für nginx als Reverse Proxy |
| `docker-compose.override.example.yml` | Shop nur auf `127.0.0.1:3000`, ohne Caddy – für einen vorhandenen eigenen Proxy |
| `deploy/systemd/*` | Dienste für den Betrieb ohne Docker |
| `deploy/windows/cron-schleife.ps1` | Automatisierung für Windows mit eingebetteter Datenbank |

Alle Vorlagen außer der Cron-Schleife sind ungeprüft. Hinter einem Proxy `TRUST_PROXY=true` setzen, sonst nicht.
