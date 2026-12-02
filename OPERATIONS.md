# Betrieb – NEXORA

Kurzfassung für den laufenden Betrieb. Tägliche bis jährliche Aufgaben und die ausführliche Fehlersuche stehen
in [docs/BETRIEB.md](docs/BETRIEB.md), Sicherung und Wiederherstellung im Detail in
[docs/INSTALLATION.md](docs/INSTALLATION.md#datensicherung).

## Betrieb rund um die Uhr

- 24/7 setzt einen dauerhaft erreichbaren Server voraus (Docker Compose oder systemd). Es ist **kein**
  Hosting-Vertrag abgeschlossen; Kostenrahmen in [COSTS.md](COSTS.md).
- Docker: Alle Dauerdienste (`db`, `app`, `worker`, `caddy`) haben `restart: unless-stopped`; nach einem
  Neustart des Servers starten sie wieder, sofern der Docker-Dienst beim Booten startet
  (`systemctl enable docker`). systemd: `systemctl enable --now shop-app shop-worker shop-backup.timer`.
- Die lokale Windows-Variante mit eingebetteter Datenbank ist **nicht** für den öffentlichen 24/7-Betrieb gedacht.
- Der Shop alarmiert nicht von selbst bei einem Totalausfall. Eine externe Überwachung auf
  `https://<Domain>/api/health` einrichten (Antwort `ok`). Zusätzlich zeigt die Verwaltung den Betriebszustand
  (`/admin/errors/system`), Telegram-Meldungen sind optional (`TELEGRAM_BOT_TOKEN`, `/admin/settings/notifications`).

## Worker und Cron

| Umgebung | Automatisierung | Prüfen |
|---|---|---|
| Docker | Dienst `worker` (`node ops/worker.mjs`) | `docker compose ps worker`, `docker compose logs worker` |
| systemd | `shop-worker.service` (`scripts/worker.ts`) | `systemctl status shop-worker`, `journalctl -u shop-worker` |
| Windows, PGlite | `deploy\windows\cron-schleife.ps1` ruft jede Minute `/api/cron` des laufenden Shops | Fenster der Cron-Schleife |

- **Mit PGlite nie `npm run worker` neben dem laufenden Shop** – die eingebettete Datenbank verträgt nur einen
  Prozess und hat keine Sperre gegen einen zweiten Zugriff.
- Der Worker verarbeitet alle 5 s fällige Jobs und plant jede Minute die wiederkehrenden Aufgaben ein; bei
  jeder Runde schreibt er einen Herzschlag für den Systemstatus. Auch über `/api/cron` wird ein Herzschlag
  geschrieben (`ops.heartbeat`).
- Steht die Automatisierung, entstehen nach einer Zahlung keine Rechnung, keine Mail und keine
  Lieferantenbestellung. Die Jobs gehen nicht verloren und werden nachgeholt.
- Jobs im Überblick und ihre Bedeutung: [ARCHITECTURE.md](ARCHITECTURE.md#jobs-und-automatisierung),
  [docs/BETRIEB.md](docs/BETRIEB.md). Verwaltung: `/admin/automation`.

## Datensicherung

| Weg | Umfang | Hinweis |
|---|---|---|
| Verwaltung `/admin/backups` („Jetzt sichern“) | Datenbank, Dateiablage oder beides | Recht `backups.manage` |
| Job `backup.run` (`ops.daily_backup`) | Datenbank, täglich ab 03:00 Uhr (Europe/Rome), einmal je Tag | braucht laufende Automatisierung |
| `scripts/backup.sh pglite` / `docker` / `postgres` | Datenbank mit Rotation und `.sha256` | `pglite` nur bei **gestopptem** Shop |
| systemd `shop-backup.timer` | Datenbank nachts | nach `/var/backups/shop` |

- Ziel: `BACKUP_DIR` (Docker: Volume `backups`, auf den Host kopieren mit
  `docker compose cp worker:/app/backups ./backups-container`). Aufbewahrung: `BACKUP_KEEP_DAYS` (Standard 14),
  mindestens `BACKUP_KEEP_MIN` (Standard 7). `scripts/backup.sh` und `scripts/restore.sh` lesen diese Werte aus
  der Umgebung, ersatzweise aus der `.env`.
- `.env`-Dateien, die aus einer älteren `.env.example` erzeugt wurden, enthalten leere Zeilen `BACKUP_DIR=`,
  `NEXORA_FILES_DIR=` und `NEXORA_COMMIT=`. Diese Zeilen löschen oder mit `#` auskommentieren: Unter systemd
  hebt ein leeres `BACKUP_DIR=` den Wert `/var/backups/shop` der Units auf, und unter Docker überdeckt ein leeres
  `NEXORA_COMMIT=` den Commit aus dem Build (Systemstatus zeigt dann „unbekannt“). `install.sh` weist auf die
  leere `NEXORA_COMMIT`-Zeile hin.
- Die `.env` ist **nicht** Teil der Sicherung – getrennt und verschlüsselt aufbewahren.
- Sicherungen enthalten Kundendaten und werden von den Skripten nicht verschlüsselt. Eine verschlüsselte Kopie
  gehört außer Haus.

### Wiederherstellung und Wiederherstellungstest

| Sicherung | Befehl |
|---|---|
| PGlite aus `scripts/backup.sh` | `scripts/restore.sh pglite <Datei>` (Shop vorher beenden) |
| PGlite aus Verwaltung/Job (`nexora-pglite-*.tar.gz`) | `scripts/restore.sh pglite-dump <Datei>` |
| Docker | `scripts/restore.sh docker <Datei>`, danach `docker compose up -d` |
| PostgreSQL (systemd) | `scripts/restore.sh postgres <Datei>`, danach Migration |

`restore.sh` ersetzt den Datenbestand vollständig, fragt nach (`--yes` ohne Rückfrage) und legt vorher eine
Sicherung des aktuellen Standes an (`--no-backup` schaltet das ab).

**Wiederherstellungstest:** vor dem Start einmal, danach vierteljährlich, am besten auf einem zweiten Rechner.
Übungsablauf (inkl. „Sicherung älter als Programmstand“) in
[docs/INSTALLATION.md](docs/INSTALLATION.md#wiederherstellung). Danach prüfen: Healthcheck `ok`, Anmeldung,
letzte Bestellungen, Rechnungsnummern lückenlos. Zahlungen seit dem Sicherungszeitpunkt im Stripe-Dashboard
nachsehen. Stand: Sicherung und Wiederherstellung der eingebetteten Datenbank wurden durchgespielt;
`pg_dump`/`pg_restore` (Docker, PostgreSQL) sind ungeprüft.

## Fehlerprotokoll

- Verwaltung `/admin/errors`: Fehler aus Anfragen, Worker-Einplanung, Verarbeitung, Abstürze und tote Jobs
  (`dead`) mit Fingerabdruck zum Zusammenfassen gleicher Fehler (`src/server/ops/errors.ts`, `fingerprint.ts`).
- Systemstatus `/admin/errors/system`: Herzschlag von Worker/Scheduler, Datenbank, Programmstand
  (`NEXORA_COMMIT` bzw. Build-Argument `GIT_COMMIT`).
- Prozessprotokolle (eine JSON-Zeile je Ereignis): Docker `docker compose logs --tail 200 app worker migrate`,
  systemd `journalctl -u shop-app -u shop-worker -n 200`.
- Audit-Log `/admin/audit-log`: Anmeldungen, Rollen- und Einstellungsänderungen.

## Updates

1. **Vorher sichern** – Migrationen laufen nur vorwärts; der Weg zurück ist die Sicherung.
2. Docker: `docker compose build && docker compose up -d`; der Dienst `migrate` wendet neue Migrationen vor
   dem Start von `app` und `worker` an. Basis-Images: `docker compose pull db caddy`, dann `docker compose up -d`.
3. systemd und Windows: Ablauf in [docs/INSTALLATION.md](docs/INSTALLATION.md#aktualisierung).
4. Monatlich Betriebssystem, Node.js, PostgreSQL und `npm audit` prüfen; Sicherheitsupdates von Next.js zeitnah.
5. Die hinterlegten EU-Steuersätze werden nicht automatisch aktualisiert – quartalsweise prüfen
   ([docs/BETRIEB.md](docs/BETRIEB.md)).

## Not-Aus

Verwaltung `/admin/control` (Recht `control.killswitch`, Eigentümer und Administrator). Jede Änderung steht im
Ereignisprotokoll des Control Centers.

| Schalter | Wirkung |
|---|---|
| Lieferantenbestellungen (`purchaseOrders`) | keine automatische Übermittlung an Lieferanten |
| Verkäufe (`sales`) | die Kasse nimmt keine neuen Bestellungen an |
| Werbeausgaben (`adSpend`) | das Control-Gate verweigert Aktionen mit Werbeausgaben (eine Werbeplattform ist nicht angebunden) |

Weitere Notbremsen: Modus auf `manual` stellen (jede Lieferantenbestellung braucht Freigabe), Limits auf 0.
Letztes Mittel bei akuter Gefahr: Shop vom Netz nehmen (`docker compose stop caddy` bzw.
`systemctl stop shop-app`). Laufende Stripe-Zahlungen werden nach dem Wiederanlauf über die Webhooks nachgeholt,
weil Stripe Meldungen mehrere Tage erneut zustellt.
