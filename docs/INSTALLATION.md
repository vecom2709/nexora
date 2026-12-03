# Installation

Diese Anleitung führt Schritt für Schritt durch drei Wege, den Shop zu betreiben:

| Variante | Für wen | Datenbank | Stand der Prüfung |
|---|---|---|---|
| **A** – lokal unter Windows, ohne Docker | Ausprobieren, Einrichten, Testmodus | eingebettet (Ordner `.data`) | Einzelschritte auf dem Entwicklungsrechner ausgeführt (siehe unten) |
| **B** – Docker Compose auf einem Server | Produktivbetrieb, empfohlen | PostgreSQL 17 im Container | **ungeprüft** – auf dem Entwicklungsrechner gab es kein Docker |
| **C** – VPS ohne Docker (systemd) | Produktivbetrieb auf einem einfachen Linux-Server | PostgreSQL auf dem Server | **ungeprüft** – Vorlagen, auf keinem Linux-Server ausgeführt |

> **Ehrlicher Hinweis zum Prüfstand.** Entwickelt wurde auf einem Windows-Rechner ohne Docker und ohne
> PostgreSQL-Server. Alles rund um Docker (Dockerfile, `docker-compose.yml`, Caddyfile), systemd, nginx und der
> Betrieb gegen einen echten PostgreSQL-Server wurde sorgfältig nach der Dokumentation geschrieben, aber **noch
> nie gestartet**. Für Variante B steht unten eine Prüfliste für den ersten Lauf. Bitte den Shop erst öffentlich
> machen, wenn diese Liste abgehakt ist.

Was tatsächlich ausgeführt wurde, steht am Ende unter [Was geprüft ist](#was-geprüft-ist).

---

## Voraussetzungen

- **Node.js 24** (LTS) mit npm – für Variante A und C. Prüfen: `node -v` (muss mit `v24` beginnen; mindestens `v22`).
- **Git Bash** (kommt mit „Git for Windows“) – nur unter Windows und nur für die Sicherungsskripte.
- **Docker Engine mit Compose-Plugin** – nur Variante B. Prüfen: `docker compose version`.
- Für den Produktivbetrieb (B, C): ein Server mit öffentlicher IP, eine **Domain**, deren DNS-Eintrag (A/AAAA) auf
  den Server zeigt, und offene Ports **80** und **443**.
- Ein **Stripe-Konto** (zunächst nur Testmodus, siehe [STRIPE.md](STRIPE.md)).
- Zugangsdaten eines **SMTP-Postfachs** für den Mailversand (ohne SMTP werden Mails nur protokolliert, nicht verschickt).

### Geheimnisse erzeugen

Der Shop braucht zwei zufällige Geheimnisse. So wird je eines erzeugt (Befehl zweimal ausführen, zwei
verschiedene Werte verwenden):

```
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

- `APP_SECRET` – verschlüsselt u. a. die 2FA-Geheimnisse und die Lieferanten-Zugangsdaten. Mindestens 32
  Zeichen. Im Produktivmodus (`NODE_ENV=production`, also Variante B und C sowie `npm start`) brechen der
  Worker (`worker_crashed` im Protokoll) und die Einrichtung (`npm run setup` bzw. der Compose-Dienst `migrate`,
  Exit 1) ohne gültigen Wert sofort ab – jeweils mit der Meldung `APP_SECRET fehlt oder ist kuerzer als 32
  Zeichen`. Auch der Shop selbst bricht beim Start ab (`src/instrumentation.ts`, gleiche Meldung im
  Protokoll); in Variante B wartet er zusätzlich auf `migrate`.
  **Nie ändern, nie verlieren:** Mit einem anderen Wert lassen sich gespeicherte 2FA-Geheimnisse nicht mehr
  entschlüsseln.
- `CRON_SECRET` – schützt den Automatisierungs-Endpunkt `/api/cron`.

Die Datei `.env` enthält alle Geheimnisse. Sie wird **nicht** eingecheckt, gehört in keine Sicherung, die
unverschlüsselt herumliegt, und wird getrennt aufbewahrt (z. B. im Passwortmanager).

---

## Variante A – lokal unter Windows ohne Docker

Der Shop läuft mit einer eingebetteten PostgreSQL-Datenbank (PGlite); die Daten liegen im Ordner `.data`
im Projektverzeichnis. Es ist kein Datenbankserver nötig.

> **Wichtigste Regel dieser Variante:** Die eingebettete Datenbank darf immer nur von **einem** Programm
> gleichzeitig geöffnet sein. Es gibt keine Sperre, die einen zweiten Zugriff verhindert – zwei Programme
> gleichzeitig können die Daten zerstören. Deshalb:
> - Solange der Shop läuft, **nicht** `npm run worker`, `npm run db:migrate`, `npm run setup` oder
>   `npm run admin:create` starten. Für diese Befehle den Shop vorher beenden (Strg+C im Shop-Fenster).
> - Die Automatisierung übernimmt in dieser Variante **nicht** `npm run worker`, sondern das Skript
>   `deploy\windows\cron-schleife.ps1` (Schritt 7). Es stößt die Arbeit im laufenden Shop an.

Alle Befehle in PowerShell im Projektordner ausführen.

### 1. Abhängigkeiten installieren

```
npm ci
```

### 2. Konfiguration anlegen

```
Copy-Item .env.example .env
notepad .env
```

In der `.env` eintragen:

| Eintrag | Wert |
|---|---|
| `APP_URL` | `http://localhost:3000` (so lassen) |
| `DATABASE_URL` | leer lassen (= eingebettete Datenbank) |
| `APP_SECRET` | erstes erzeugtes Geheimnis |
| `CRON_SECRET` | zweites erzeugtes Geheimnis |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Testschlüssel, siehe [STRIPE.md](STRIPE.md) – kann zunächst leer bleiben |
| `STRIPE_LIVE_MODE_CONFIRMED` | `false` (so lassen) |
| `SMTP_…` | Zugangsdaten des Postfachs – kann zunächst leer bleiben |
| `TRUST_PROXY` | `false` (so lassen) |

### 3. Datenbank einrichten

```
npm run setup
```

Das legt die Tabellen an und schreibt die Grunddaten. Der Befehl kann gefahrlos wiederholt werden.

Am Ende zeigt er eine Liste „Stand der Einrichtung“ mit allem, was bis zum ersten Verkauf noch fehlt.

> `npm run setup`, `npm run worker` und `npm run admin:create` lesen die `.env` selbst (wie der Shop,
> `scripts/load-env.ts`); bereits gesetzte Umgebungsvariablen haben Vorrang.
> Der Hinweis der Liste auf `npm run worker` gilt **nicht** für diese Variante (siehe Regel oben).

### 4. Administrator anlegen

```
npm run admin:create
```

Das Skript fragt nach E-Mail-Adresse und Passwort (mindestens 12 Zeichen, Eingabe verdeckt).
Bei verlorenem 2FA-Gerät: Shop beenden, dann `npm run admin:create -- --reset-2fa`.

### 5. Bauen

```
npm run build
```

### 6. Starten

```
npm start
```

Der Shop ist unter <http://localhost:3000> erreichbar, die Verwaltung unter <http://localhost:3000/admin>.

- Beim Start erscheint die Warnung `"next start" does not work with "output: standalone" configuration`.
  Sie ist in dieser Variante **ohne Bedeutung**: Die Einstellung `standalone` wird nur für das Docker-Image
  gebraucht; `npm start` funktioniert trotzdem (auf dem Entwicklungsrechner ausprobiert).
- Im Browser immer `http://localhost:3000` verwenden, nicht die IP-Adresse des Rechners: Das Anmelde-Cookie
  ist im Produktivmodus nur für sichere Verbindungen freigegeben. Browser behandeln `localhost` als sicher,
  eine IP-Adresse im Heimnetz ohne HTTPS dagegen nicht – dort klappt die Anmeldung nicht. Erfahrungsgemäß
  funktioniert das in Chrome, Edge und Firefox; Safari lehnt solche Cookies auch auf `localhost` ab.
- Fenster offen lassen. Beenden mit Strg+C.

### 7. Automatisierung starten

In einem **zweiten** PowerShell-Fenster im Projektordner:

```
powershell -ExecutionPolicy Bypass -File deploy\windows\cron-schleife.ps1
```

Das Skript ruft jede Minute `/api/cron` des laufenden Shops auf (mit dem `CRON_SECRET` aus der `.env`).
Dadurch werden Bestellbestätigungen verschickt, Rechnungen erzeugt, Lieferantenbestellungen angelegt,
Feeds abgeglichen und unbezahlte Bestellungen storniert. **Ohne dieses Fenster passiert nach einer Zahlung
nichts weiter.** Fenster offen lassen.

### 8. Prüfen

```
node scripts/healthcheck.mjs
```

Antwort `ok` bedeutet: Der Shop läuft und erreicht seine Datenbank.

Weiter mit [Ersteinrichtung in der Verwaltung](#ersteinrichtung-in-der-verwaltung).

**Grenzen dieser Variante:** kein HTTPS, nur vom eigenen Rechner erreichbar, eine einzige Datenbankdatei
ohne gleichzeitigen Zugriff. Sie ist für Einrichtung und Testmodus gedacht, **nicht für den öffentlichen
Verkauf**. Die Daten lassen sich nicht automatisch nach PostgreSQL (Variante B/C) übernehmen – für den
Produktivbetrieb wird dort neu eingerichtet.

---

## Variante B – Docker Compose auf einem Server

> **Ungeprüft bis zum ersten Lauf.** Bitte die [Prüfliste](#prüfliste-für-den-ersten-lauf-mit-docker) unten
> beim ersten Start vollständig durchgehen.

Es laufen fünf Dienste: `db` (PostgreSQL 17), `migrate` (läuft bei jedem Start einmal: Tabellen und
Grunddaten), `app` (Shop), `worker` (Automatisierung), `caddy` (HTTPS mit automatischem Zertifikat).
Von außen erreichbar ist nur Caddy auf Port 80/443; die Datenbank hat keinen offenen Port.

### 1. Projekt auf den Server bringen

Projektordner auf den Server kopieren (z. B. nach `/opt/shop`) und dorthin wechseln.

> Wurde das Projekt von einem Windows-Rechner kopiert, können Textdateien Windows-Zeilenenden tragen. Dann
> scheitern die Shell-Skripte unter Linux mit Meldungen wie `$'\r': command not found`. Abhilfe (gilt auch
> für Variante C), einmalig im Projektordner:
> `sed -i 's/\r$//' scripts/*.sh deploy/systemd/* deploy/Caddyfile`

### 2. Konfiguration anlegen

```
cp .env.example .env
chmod 600 .env
nano .env
```

Einträge wie in Variante A, mit diesen Unterschieden:

| Eintrag | Wert |
|---|---|
| `APP_SECRET`, `CRON_SECRET` | je ein erzeugtes Geheimnis (ohne Node auf dem Server: `openssl rand -base64 48 \| tr -d '\n=+/'`) |
| `APP_URL`, `DATABASE_URL`, `TRUST_PROXY` | werden von `docker-compose.yml` gesetzt; die Werte in der `.env` sind hier ohne Wirkung |

Zusätzlich **ans Ende der `.env` anfügen**:

```
SHOP_DOMAIN=shop.example.com
ACME_EMAIL=betreiber@example.com
POSTGRES_PASSWORD=<zufälliges Passwort, nur Buchstaben und Ziffern>
```

- `SHOP_DOMAIN`: die Domain ohne `https://`. Daraus entsteht `APP_URL=https://<SHOP_DOMAIN>`.
- `ACME_EMAIL`: Adresse für Hinweise der Zertifizierungsstelle (Let's Encrypt).
- `POSTGRES_PASSWORD`: z. B. mit `openssl rand -hex 24` erzeugen. **Nur Buchstaben und Ziffern**, weil das
  Passwort unverändert in die Verbindungsadresse eingesetzt wird. Nach dem ersten Start nicht mehr ändern
  (die Datenbank übernimmt es nur beim allerersten Anlegen).
- In keinem Wert der `.env` das Zeichen `$` verwenden (Compose würde es als Variable deuten).

### 3. Bauen und starten

```
docker compose build
docker compose up -d
docker compose ps
```

Nach kurzer Zeit zeigen `db` und `app` den Zustand `healthy`, `migrate` ist mit Code 0 beendet,
`worker` und `caddy` laufen. Caddy holt beim ersten Aufruf der Domain das Zertifikat.

### 4. Administrator anlegen

```
docker compose run --rm app node ops/create-admin.mjs
```

### 5. Prüfen

```
docker compose exec app node ops/healthcheck.mjs
docker compose logs --tail 50 migrate app worker caddy
```

Dann `https://<SHOP_DOMAIN>/admin` im Browser öffnen.

### Prüfliste für den ersten Lauf mit Docker

Jeden Punkt ausführen und abhaken. Schlägt einer fehl: Shop nicht öffentlich machen, Protokoll
(`docker compose logs <dienst>`) sichern und den Fehler beheben lassen.

1. [ ] `docker compose config --quiet` meldet keinen Fehler (Compose-Datei und `.env` sind gültig).
2. [ ] `docker compose build` läuft durch. Achten auf: `npm ci`, `npm run build`, und den Schritt
       `node deploy/docker/bundle-scripts.mjs` (bündelt die Betriebsskripte; braucht das Paket `esbuild`,
       das über `tsx` mitinstalliert wird).
3. [ ] `docker compose run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile` meldet `Valid configuration`.
4. [ ] `docker compose up -d` – danach `docker compose ps`: `db` healthy, `app` healthy, `worker` und `caddy` „running“.
5. [ ] `docker compose logs migrate` zeigt `Migrationen angewendet.` und **keinen** Hinweis
       `ops/setup.mjs fehlt` (sonst wurden die Grunddaten nicht angelegt).
5a. [ ] In der Liste „Stand der Einrichtung“ desselben Protokolls steht `[x] APP_SECRET`; zusätzlich
        antwortet `docker compose exec app node -e "process.exit((process.env.APP_SECRET||'').length>=32?0:1)"`
        mit Code 0 (`echo $?`). Fehlt das Geheimnis, endet `migrate` mit Code 1 und `app`/`worker` starten nicht.
6. [ ] `docker compose exec app node ops/healthcheck.mjs` antwortet `ok`.
7. [ ] `docker compose exec app id -u` antwortet **nicht** mit `0` (der Shop läuft nicht als root).
8. [ ] `docker compose logs worker` zeigt `worker_started` und keine wiederkehrenden Fehler.
       Der Worker läuft mit schreibgeschütztem Dateisystem; meldet er Schreibfehler (`EROFS`), in
       `docker-compose.yml` beim Dienst `worker` die Zeile `read_only: true` entfernen und den Fehler melden.
9. [ ] `https://<SHOP_DOMAIN>` zeigt den Shop mit gültigem Zertifikat; `http://` leitet auf `https://` um.
10. [ ] Seite im Browser ohne Fehler in der Konsole (F12): Stile, Skripte und Bilder werden geladen
        (prüft, dass `.next/static` und `public` im Image liegen und die Content-Security-Policy passt).
11. [ ] `docker compose run --rm app node ops/create-admin.mjs` legt den Administrator an; Anmeldung unter `/admin` klappt.
12. [ ] `https://<SHOP_DOMAIN>/api/cron` antwortet mit 404 (von außen gesperrt).
13. [ ] Vom eigenen Rechner aus ist Port 5432 des Servers **nicht** erreichbar.
14. [ ] Ein Produktbild von einem Lieferanten-Host wird angezeigt (prüft die Bildoptimierung im Container).
15. [ ] Testbestellung im Stripe-Testmodus vollständig durchgespielt ([STRIPE.md](STRIPE.md)); Bestätigungsmail kommt an.
16. [ ] `scripts/backup.sh docker` schreibt eine Sicherung; Wiederherstellung einmal geübt
        (siehe [Wiederherstellung](#wiederherstellung)).
17. [ ] Server neu starten (`reboot`): Alle Dienste kommen von selbst wieder hoch.
18. [ ] In der Verwaltung zeigt das Audit-Log bei der eigenen Anmeldung die **eigene** IP-Adresse, nicht die
        des Containers (prüft die Weitergabe der Besucheradresse durch Caddy).

Der GitHub-Workflow `.github/workflows/ci.yml` enthält einen Job „Docker-Image und Compose-Probelauf“, der die
Punkte 1–8 automatisch durchspielt, sobald das Projekt in ein GitHub-Repository geschoben wird. Auch dieser
Job ist bisher nie gelaufen.

### Bereits ein eigener Reverse Proxy auf dem Server?

`docker-compose.override.example.yml` nach `docker-compose.override.yml` kopieren: Der Shop wird dann nur auf
`127.0.0.1:3000` veröffentlicht und Caddy bleibt aus. Vorlage für nginx: `deploy/nginx.conf.example`.

---

## Variante C – VPS ohne Docker (systemd)

> **Ungeprüft.** Die Unit-Dateien sind Vorlagen und wurden auf keinem Linux-Server gestartet. Die
> Startbefehle selbst (Worker, Migration) wurden unter Windows ausprobiert.

Annahmen: Debian/Ubuntu, Projekt unter `/opt/shop`, eigener Benutzer `shop`, PostgreSQL auf demselben
Server, Node.js 24 unter `/usr/bin/node`, Caddy oder nginx als Reverse Proxy. Befehle als root.

### 1. Grundlagen

```
adduser --system --group --home /opt/shop --shell /usr/sbin/nologin shop
apt install postgresql postgresql-client
```

Node.js 24 über die Paketquelle der Distribution oder NodeSource installieren (nicht über nvm im
Heimatverzeichnis – die Dienste dürfen `/home` nicht lesen).

### 2. Datenbank anlegen

```
sudo -u postgres createuser --pwprompt shop
sudo -u postgres createdb --owner shop shop
```

Passwort nur aus Buchstaben und Ziffern wählen (es steht in der Verbindungsadresse).

### 3. Projekt und Konfiguration

Projekt nach `/opt/shop` kopieren, dann:

```
cd /opt/shop
cp .env.example .env
chmod 600 .env
nano .env
```

| Eintrag | Wert |
|---|---|
| `APP_URL` | `https://shop.example.com` (exakt die Adresse im Browser) |
| `DATABASE_URL` | `postgres://shop:<Passwort>@127.0.0.1:5432/shop` |
| `APP_SECRET`, `CRON_SECRET` | je ein erzeugtes Geheimnis |
| `TRUST_PROXY` | **`true`** – muss in der `.env` stehen; die Angabe in der Unit-Datei allein genügt nicht |
| `BACKUP_DIR` | **`/var/backups/shop`** – Zeile `#BACKUP_DIR=/var/backups/shop` einkommentieren. Werte der `.env` haben bei systemd Vorrang vor `Environment=` der Units, auch leere: ein leeres `BACKUP_DIR=` schickt die Sicherungen in den schreibgeschützten Projektordner bzw. nach `.next/standalone/backups` (geht beim nächsten Build verloren) |
| `NEXORA_FILES_DIR`, `NEXORA_COMMIT` | nur setzen, wenn ein Wert bekannt ist; keine leeren Zeilen anlegen |
| Stripe, SMTP | wie Variante A |

```
chown -R shop:shop /opt/shop
```

### 4. Installieren, einrichten, bauen

```
cd /opt/shop
sudo -u shop npm ci
sudo -u shop node --env-file=.env --conditions=react-server --import tsx scripts/migrate.ts
sudo -u shop node --env-file=.env --conditions=react-server --import tsx scripts/setup.ts
sudo -u shop node --env-file=.env --conditions=react-server --import tsx scripts/create-admin.ts
sudo -u shop npm run build
sudo -u shop cp -r public .next/standalone/
sudo -u shop cp -r .next/static .next/standalone/.next/
```

> **Wichtig:** Hier bewusst die langen Befehle mit `--env-file=.env` verwenden, nicht `npm run db:migrate`.
> Die Skripte `migrate` und `create-admin` lesen die `.env` nicht selbst. Ohne `--env-file` sähen sie keine
> `DATABASE_URL` und würden stillschweigend eine eingebettete Datenbank unter `/opt/shop/.data` anlegen statt
> PostgreSQL zu verwenden. (In Variante A ist das unerheblich, in Variante B setzt Compose die Variablen.)

Die beiden `cp`-Befehle sind **nach jedem** `npm run build` nötig – sonst fehlen Stile, Skripte und Bilder.

### 5. Dienste einrichten

```
cp deploy/systemd/shop-app.service deploy/systemd/shop-worker.service /etc/systemd/system/
cp deploy/systemd/shop-backup.service deploy/systemd/shop-backup.timer /etc/systemd/system/
install -d -o shop -g shop -m 700 /var/backups/shop
systemd-analyze verify /etc/systemd/system/shop-app.service /etc/systemd/system/shop-worker.service
systemctl daemon-reload
systemctl enable --now shop-app shop-worker shop-backup.timer
systemctl status shop-app shop-worker
```

### 6. Reverse Proxy mit HTTPS

- **Caddy** (einfachster Weg): `apt install caddy`, in `/etc/caddy/Caddyfile` den Inhalt von `deploy/Caddyfile`
  übernehmen, `{$SHOP_DOMAIN}` und `{$ACME_EMAIL}` durch die echten Werte und `app:3000` durch
  `127.0.0.1:3000` ersetzen, dann `systemctl reload caddy`.
- **nginx**: `deploy/nginx.conf.example` (Hinweise stehen in der Datei).

### 7. Prüfen

```
node /opt/shop/scripts/healthcheck.mjs
journalctl -u shop-app -u shop-worker -n 50
```

Danach die Punkte 9–18 der Docker-Prüfliste sinngemäß durchgehen.

---

## Ersteinrichtung in der Verwaltung

Anmelden unter `/admin` mit dem angelegten Administrator. Die Reihenfolge ist wichtig, weil spätere
Schritte auf frühere aufbauen (Rechnungen brauchen Firmendaten, Preise brauchen das Steuerregime).

1. **Zwei-Faktor-Anmeldung (2FA) aktivieren** – zuerst, bevor echte Daten im System sind. Authenticator-App
   (TOTP) einrichten; das Gerät sicher verwahren. Notfall bei Verlust: `admin:create` mit `--reset-2fa`.
2. **Firmendaten** – `/admin/settings`: Firmenname, Anschrift, Partita IVA, Codice Fiscale, PEC, REA, IBAN,
   Support-E-Mail. Diese Angaben erscheinen auf Rechnungen und im Impressum; unvollständige Angaben machen
   Rechnungen fehlerhaft.
3. **Steuerregime** – `/admin/settings`: Forfettario oder Ordinario, OSS-Registrierung ja/nein, Preise
   inkl./exkl. Umsatzsteuer, Nummernkreise für Rechnungen und Gutschriften. **Vor der ersten Bestellung mit dem
   Steuerberater (commercialista) abstimmen** – das Regime bestimmt Steuerausweis und Rechnungstexte.
4. **Lieferländer und Versandtarife** – `/admin/settings` (Lieferländer) und `/admin/shipping` (Tarife je
   Zone/Gewicht/Bestellwert). Ohne passenden Tarif kann in ein Land nicht bestellt werden.
5. **Lieferant und Feed** – `/admin/suppliers`: Lieferant anlegen, Art der Bestellübermittlung (E-Mail oder
   manuell), Feed (CSV/XML) hinterlegen und die Spalten zuordnen, ersten Abgleich auslösen.
6. **Kategorien** – `/admin/categories`.
7. **Produkte prüfen und aktivieren** – `/admin/products`: Importierte Produkte sind zunächst zu prüfen:
   Texte und Übersetzungen, Bilder, Verkaufspreis und Marge, Gewicht, Bestand. Erst dann aktivieren.
8. **Rechtstexte prüfen** – Impressum, AGB, Widerruf, Datenschutz, Versand und Zahlung im Shop aufrufen und
   rechtlich prüfen lassen. Der Shop liefert Vorlagen, keine Rechtsberatung.
9. **Stripe im Testmodus** – [STRIPE.md](STRIPE.md): Testbestellung, Rechnung, Lieferantenbestellung,
   Versandmeldung und Erstattung einmal vollständig durchspielen.
10. **Weitere Benutzer** – `/admin/users`: Mitarbeiterkonten mit der Rolle „staff“ statt geteilter Admin-Zugänge.
11. **Sicherung einrichten und Wiederherstellung üben** – siehe unten.

Die genaue Beschriftung der Felder ergibt sich aus der Verwaltungsoberfläche; die Pfade oben sind fest.

---

## Aktualisierung

Vor jeder Aktualisierung: **Datensicherung** anlegen. Migrationen laufen nur vorwärts – der Weg zurück ist
die Sicherung.

**Variante A**

1. Cron-Fenster und Shop beenden (Strg+C).
2. Sicherung (siehe unten).
3. Neuen Programmstand einspielen, dann: `npm ci`, `npm run setup`, `npm run build`, `npm start`, Cron-Fenster wieder starten.

**Variante B**

```
scripts/backup.sh docker
docker compose build
docker compose up -d
docker compose logs --tail 50 migrate app
```

`migrate` wendet neue Migrationen automatisch an, bevor `app` und `worker` neu starten.

**Variante C**

```
systemctl start shop-backup.service
systemctl stop shop-app shop-worker
cd /opt/shop
sudo -u shop npm ci
sudo -u shop node --env-file=.env --conditions=react-server --import tsx scripts/migrate.ts
sudo -u shop node --env-file=.env --conditions=react-server --import tsx scripts/setup.ts
sudo -u shop npm run build
sudo -u shop cp -r public .next/standalone/
sudo -u shop cp -r .next/static .next/standalone/.next/
systemctl start shop-app shop-worker
```

---

## Datensicherung

`scripts/backup.sh` sichert die Datenbank und räumt alte Sicherungen auf (Standard: älter als 14 Tage wird
gelöscht, die neuesten 7 bleiben immer). Ziel: Ordner `backups` im Projekt bzw. `BACKUP_DIR`.

| Variante | Befehl | Ergebnis |
|---|---|---|
| A (eingebettet) | Shop und Cron-Fenster beenden, dann in **Git Bash**: `scripts/backup.sh pglite` | `shop-pglite-<Zeit>.tar.gz` |
| B (Docker) | `scripts/backup.sh docker` | `shop-db-<Zeit>.dump` |
| C (PostgreSQL) | automatisch jede Nacht über `shop-backup.timer`; von Hand: `systemctl start shop-backup.service` | `/var/backups/shop/shop-db-<Zeit>.dump` |

- Variante A: Das Skript weigert sich, solange unter Port 3000 noch ein Server antwortet. Läuft der Shop auf
  einem anderen Port, diesen mitgeben: `PORT=3100 scripts/backup.sh pglite`. Ohne Git Bash genügt es auch, bei
  **beendetem** Shop den Ordner `.data` vollständig zu kopieren.
- Variante B täglich automatisch: als root `crontab -e` und eintragen
  `15 3 * * * cd /opt/shop && scripts/backup.sh docker >> /var/log/shop-backup.log 2>&1`.
- Zu jeder Sicherung entsteht eine Prüfsummendatei (`.sha256`).
- **Sicherung aus der Anwendung (Docker):** Der Worker legt jede Nacht ab 03:00 Uhr (Rom) eine
  **Vollsicherung** im Volume `backups` an (`nexora-full-<Zeit>/`). Sie enthält den Datenbankabzug
  (`nexora-db-<Zeit>.dump`) und – sobald Bilder hochgeladen wurden – die **Medienbibliothek**
  (`nexora-files-<Zeit>.tar.gz` mit dem Ordner `media/`). Von Hand: Verwaltung → Datensicherung.
  Auf den Host kopieren: `docker compose cp worker:/app/backups ./backups-container`.
- **Nicht enthalten ist die `.env`.** Sie muss getrennt gesichert werden. Ohne `APP_SECRET` sind
  2FA-Geheimnisse aus der Sicherung nicht mehr nutzbar.
- Die Sicherung enthält Kundendaten. Eine Kopie gehört **verschlüsselt außer Haus** (anderer Rechner,
  anderer Standort). Eine Sicherung, die nur auf dem Server liegt, hilft beim Ausfall des Servers nicht.
- Geschäftsunterlagen (Rechnungen, FatturaPA-XML) zusätzlich regelmäßig aus der Verwaltung exportieren
  und nach den italienischen Aufbewahrungsfristen ablegen – siehe [BETRIEB.md](BETRIEB.md).

## Wiederherstellung

`scripts/restore.sh` **ersetzt den aktuellen Datenbestand vollständig** und fragt deshalb nach. Vorher denselben
oder einen neueren Programmstand bereitstellen.

| Variante | Ablauf |
|---|---|
| A | Shop und Cron-Fenster beenden → `scripts/restore.sh pglite backups/shop-pglite-<Zeit>.tar.gz` → `npm run setup` → `npm start`. Der bisherige Stand wird nach `.data.vor-wiederherstellung-<Zeit>` verschoben, nicht gelöscht. |
| B | `scripts/restore.sh docker backups/shop-db-<Zeit>.dump` (stoppt `app` und `worker` selbst) → `docker compose up -d` (Migration läuft automatisch). |
| C | `systemctl stop shop-app shop-worker` → `sudo -u shop scripts/restore.sh postgres /var/backups/shop/shop-db-<Zeit>.dump` → Migration wie unter „Aktualisierung“ → `systemctl start shop-app shop-worker`. |
| Bilder (Docker) | `scripts/restore.sh media-docker backups-container/nexora-full-<Zeit>/nexora-files-<Zeit>.tar.gz` spielt die Bilder der Medienbibliothek in das Volume `media` ein. Vorhandene Bilder bleiben erhalten; der Shop darf weiterlaufen. |

Bei PostgreSQL (B, C) **leert das Skript die Datenbank vor dem Einspielen** (Schemata `public` und `drizzle`
werden gelöscht und neu aus der Sicherung aufgebaut). Damit verschwinden auch Tabellen, Spalten und Typen,
die eine neuere Migration seit der Sicherung angelegt hat – zusammen mit dem Migrationsstand der Sicherung.
Die anschließende Migration (Variante B automatisch, Variante C von Hand) wendet dann genau die Migrationen
an, die der Sicherung gegenüber dem Programmstand fehlen. Ein bloßes Überschreiben (`pg_restore --clean`)
ließe die neueren Objekte stehen, und die Migration scheiterte mit `relation … already exists`.

Weil nach dem Leeren ein fehlgeschlagener `pg_restore` eine leere Datenbank hinterließe, schreibt das Skript
unmittelbar davor eine Sicherung des aktuellen Standes (`scripts/backup.sh`, ohne Rotation, nach `BACKUP_DIR`
bzw. `backups/`). Wer das bewusst nicht will: `--no-backup`. Ohne Rückfrage (Übungen, Automatisierung): `--yes`.

Danach prüfen: Healthcheck, Anmeldung, letzte Bestellungen, Rechnungsnummern lückenlos.

**Wiederherstellung üben:** mindestens einmal vor dem Start und danach vierteljährlich – am besten auf einem
zweiten Rechner. Eine Sicherung, deren Wiederherstellung nie probiert wurde, ist keine. Übungsablauf für
PostgreSQL (B, C), der auch den Fall „Sicherung ist älter als der Programmstand“ abdeckt:

1. Sicherung anlegen: `scripts/backup.sh docker` (B) bzw. `systemctl start shop-backup.service` (C).
2. Eine Wegwerf-Tabelle anlegen, die eine spätere Migration darstellt –
   B: `docker compose exec db psql -U shop -d shop -c 'CREATE TABLE uebung_restore (id int);'`,
   C: `sudo -u shop psql "$DATABASE_URL" -c 'CREATE TABLE uebung_restore (id int);'`.
3. Die Sicherung aus Schritt 1 einspielen (Tabelle oben).
4. Prüfen, dass die Tabelle weg ist: derselbe `psql`-Aufruf mit `-c '\d uebung_restore'` meldet
   `Did not find any relation`.
5. Migration laufen lassen: B `docker compose up -d`, danach `docker compose ps migrate` zeigt `Exited (0)`;
   C `node --env-file=.env --conditions=react-server --import tsx scripts/migrate.ts` endet mit Code 0.
6. Healthcheck `ok`, Anmeldung in der Verwaltung klappt.

Nach einer Wiederherstellung fehlen alle Vorgänge seit dem Zeitpunkt der Sicherung. Zahlungen, die in der
Zwischenzeit bei Stripe eingegangen sind, im Stripe-Dashboard nachsehen und die betroffenen Bestellungen
von Hand klären.

---

## Was geprüft ist

Auf dem Entwicklungsrechner (Windows 11, Node 24, ohne Docker, ohne PostgreSQL-Server) am 01.12.2026 ausgeführt:

- `scripts/backup.sh` und `scripts/restore.sh`: Syntaxprüfung (`bash -n`); Sicherung, Rotation und
  Wiederherstellung der eingebetteten Datenbank in Git Bash durchgespielt, einschließlich der Weigerung bei
  laufendem Shop. Die wiederhergestellte Datenbank ließ sich öffnen.
- `scripts/startup-checks.test.ts`: Worker und `setup` brechen mit `NODE_ENV=production` ohne (oder mit zu
  kurzem) `APP_SECRET` mit Exit 1 und der Meldung `APP_SECRET fehlt oder ist kuerzer als 32 Zeichen` ab;
  `restore.sh` leert die Datenbank vor dem Einspielen (Prüfung des Skripttextes, Hilfe und Optionsprüfung).
  Das eigentliche Leeren und Einspielen mit `psql`/`pg_restore` blieb ungeprüft (kein PostgreSQL vorhanden).
- `scripts/healthcheck.mjs` gegen einen laufenden und einen gestoppten Server.
- `deploy/docker/bundle-scripts.mjs`: Die gebündelten Skripte `migrate`, `setup`, `worker` und `create-admin` liefen mit
  reinem `node` und ausschließlich den Paketen, die der `standalone`-Bau mitliefert – also in der Anordnung
  des Docker-Images, aber unter Windows und gegen die eingebettete Datenbank.
- `npm start` (= `next start`) startet trotz der `standalone`-Warnung und beantwortet Anfragen
  (mit dem Bau aus Phase 2, der die Seiten dieser Phase noch nicht enthielt).
- `deploy\windows\cron-schleife.ps1` gegen diesen laufenden Shop: Die Aufrufe von `/api/cron` wurden angenommen;
  ein falsches Geheimnis wurde mit 401 abgewiesen.
- Startbefehle aus Variante C für Migration (`node --env-file=… --import tsx scripts/migrate.ts`) und Worker.
- Zwei Prozesse konnten dieselbe eingebettete Datenbank gleichzeitig öffnen, ohne dass einer abgewiesen
  wurde – daher die strenge Ein-Prozess-Regel in Variante A.
- `docker-compose.yml`, `docker-compose.override.example.yml` und `ci.yml` wurden mit einem YAML-Parser
  eingelesen (prüft nur die Syntax, nicht die Bedeutung).
- `src/app/api/health/route.ts`: Typprüfung ohne Fehler.

**Nicht geprüft:** jeder Docker-Befehl, das gebaute Image, Caddy und das Caddyfile, nginx, systemd-Units,
`pg_dump`/`pg_restore` (Sicherungsarten `postgres` und `docker`), der Betrieb gegen einen echten
PostgreSQL-Server, der GitHub-Workflow, die Health-Route in einem gebauten Shop (der vorhandene Bau war älter als die Route),
die Anmeldung im Browser unter `http://localhost` im Produktivmodus sowie ein vollständiger Durchlauf von
Variante A am Stück mit einem frischen Bau dieser Phase (`npm run build` war in diesem Arbeitsschritt nicht
erlaubt, weil mehrere Bereiche gleichzeitig entstanden).
