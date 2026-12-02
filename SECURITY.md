# Sicherheit – NEXORA

Zusammenfassung. Jede Maßnahme mit Beleg im Code, die Pflichten des Betreibers und die bekannten Grenzen stehen
in [docs/SICHERHEIT.md](docs/SICHERHEIT.md).

> Kein Prüfbericht: Ein unabhängiger Sicherheitstest (Penetrationstest) hat nicht stattgefunden. Die Prüfwelle
> N6 (u. a. Sicherheit) ist abgeschlossen; alle bestätigten Befunde sind behoben ([BUILD_STATUS.md](BUILD_STATUS.md)).

## Maßnahmen im Überblick

| Bereich | Maßnahme | Beleg |
|---|---|---|
| Zahlung | Stripe Checkout mit Weiterleitung, Webhook nur mit gültiger Signatur, jedes Ereignis nur einmal, Test/Live-Abweichung verworfen, gezahlter Betrag mit Bestellung verglichen, Preise serverseitig | `src/server/payments`, `src/app/api/stripe/webhook/route.ts` |
| Anmeldung | scrypt-Hashes, Mindestlänge 10 (Kunden) / 12 (Verwaltung), Sperre nach Fehlversuchen, Rate-Limits, TOTP-2FA (Geheimnis AES-256-GCM verschlüsselt) | `src/server/auth` |
| Sitzungen | Cookie `__Host-session` (`HttpOnly`, `Secure`, `SameSite=Lax`), Tokens nur als SHA-256-Hash in der Datenbank | `src/server/auth/sessions.ts`, `crypto.ts` |
| Rechte | Rollen owner, admin, staff/support, accounting, commercialista; jede Seite und Aktion prüft selbst | `src/lib/permissions.ts`, `src/server/auth/permissions.ts` |
| Browser | CSP mit Nonce und `strict-dynamic`, HSTS, `X-Frame-Options: DENY`, CSRF-Prüfung gegen `APP_URL` | `src/proxy.ts`, `src/lib/ui/csp.ts`, `next.config.ts`, `src/server/auth/request.ts` |
| Endpunkte | `/api/cron` nur mit `CRON_SECRET` (sonst 503), im Docker-Setup von außen gesperrt; `/api/health` ohne Details | `src/app/api/cron/route.ts`, `deploy/Caddyfile` |
| Feeds | Abruf nur öffentlicher Adressen, Zeit- und Größenlimit | `src/server/suppliers/net/safe-fetch.ts` |
| Protokolle | Audit-Log ohne Passwörter/Tokens; Telegram-Meldungen ohne personenbezogene Kundendaten | `src/server/auth/audit.ts`, `src/server/notify/telegram.ts` |
| Buchhaltung | Journal per Datenbank-Trigger gegen UPDATE/DELETE geschützt | `drizzle/0004_nexora_integration.sql` |
| Abhängigkeiten | `npm audit --audit-level=high` als CI-Job | `.github/workflows/ci.yml` (noch nie gelaufen) |

## Geheimnisse nur in der `.env`

- Alle Geheimnisse stehen ausschließlich in der `.env`: `APP_SECRET`, `CRON_SECRET`, `STRIPE_SECRET_KEY`,
  `STRIPE_WEBHOOK_SECRET`, `SMTP_PASSWORD`, `TELEGRAM_BOT_TOKEN`, bei Docker `POSTGRES_PASSWORD`. Vorlage ohne
  Werte: `.env.example`.
- Die `.env` wird nicht eingecheckt, nicht in das Docker-Image übernommen (`.dockerignore`) und nicht per Mail
  oder Chat verschickt. Rechte 600 (`install.sh` setzt sie). Kopie getrennt und verschlüsselt aufbewahren –
  sie ist nicht Teil der Datensicherung.
- `install.ps1` und `install.sh` erzeugen die Geheimnisse mit dem Kryptografie-Generator des Systems und zeigen
  sie nicht an.
- `APP_SECRET` (mindestens 32 Zeichen) ist im Produktivmodus Pflicht; Shop, Worker und Einrichtung brechen ohne
  gültigen Wert ab. Nie ändern ohne Not: gespeicherte 2FA-Geheimnisse und Lieferanten-Zugangsdaten werden damit
  verschlüsselt.
- Der Telegram-Token gehört nie in Code, Logs oder Einstellungen – nur in die Umgebung.
- Bei Verdacht auf Abfluss: Stripe-Schlüssel im Dashboard erneuern, SMTP- und Datenbankpasswort ändern,
  `CRON_SECRET` ersetzen ([docs/SICHERHEIT.md](docs/SICHERHEIT.md), Abschnitt 2).

## Keine Kartendaten

Kartendaten erreichen den Server nie: Die Zahlung findet auf der Seite von Stripe statt (Checkout mit
Weiterleitung, `src/server/payments/index.ts`, `createCheckoutSession`). Der Shop speichert keine Kartennummern,
Prüfziffern oder Ablaufdaten. Der veröffentlichbare Schlüssel `pk_…` wird nicht verwendet.

## Live-Riegel `STRIPE_LIVE_MODE_CONFIRMED`

- Live-Schlüssel (`sk_live_…`) werden nur akzeptiert, wenn `STRIPE_LIVE_MODE_CONFIRMED` **exakt** `true` ist.
  Sonst wird kein einziger Aufruf an Stripe gesendet; die Kasse meldet „Zahlung nicht eingerichtet“
  (`src/server/payments/client.ts`, `getStripe`). Die Prüfung läuft bei jedem Aufruf.
- Auslieferungszustand: `STRIPE_LIVE_MODE_CONFIRMED=false`. Die Umstellung ist eine bewusste Handlung des
  Betreibers nach [GO_LIVE_CHECKLIST.md](GO_LIVE_CHECKLIST.md) und [docs/STRIPE.md](docs/STRIPE.md), Abschnitt 4.
- Webhook-Meldungen, deren Modus nicht zum Schlüssel passt, werden verworfen.

## Pflichten des Betreibers (Kurzfassung)

HTTPS; `TRUST_PROXY=true` nur hinter eigenem Proxy; Port 3000 nie direkt erreichbar; 2FA für jedes
Verwaltungskonto (`/admin/settings/account`); eigene Konten mit passender Rolle statt geteilter Zugänge; Updates
von Betriebssystem, Node.js, PostgreSQL und Abhängigkeiten; tägliche Sicherung mit verschlüsselter Kopie außer
Haus; Firewall nur 80/443/SSH; externe Überwachung von `/api/health`; Datenschutzpflichten (Verzeichnis,
Auftragsverarbeitung, 72-Stunden-Meldung). Ausführlich: [docs/SICHERHEIT.md](docs/SICHERHEIT.md), Abschnitt 2.

## Bekannte Grenzen (Auswahl)

Kein Penetrationstest; Docker/Caddy/nginx/systemd nie gestartet; kein echtes Stripe, kein echter SMTP-Versand,
kein echter PostgreSQL-Server verwendet; Datenbank und Sicherungen nicht verschlüsselt; `/_next/image` erlaubt
Bilder von jedem HTTPS-Host; `style-src 'unsafe-inline'`; kein CAPTCHA. Vollständige Liste: [docs/SICHERHEIT.md](docs/SICHERHEIT.md), Abschnitt 3.

Hinweis: Die Rollenbeschreibung in `docs/SICHERHEIT.md` (customer, staff, admin) stammt aus der Zeit vor NEXORA;
maßgeblich ist die Matrix in `src/lib/permissions.ts` (siehe [ARCHITECTURE.md](ARCHITECTURE.md)).

## Meldung von Sicherheitslücken

- **Nicht öffentlich melden** (kein öffentliches Issue, kein Forum). Meldung vertraulich an den Betreiber über
  die im Impressum des Shops genannte E-Mail-Adresse bzw. PEC. Eine eigene Sicherheitsadresse ist noch nicht
  festgelegt – Aufgabe des Betreibers.
- Bitte angeben: betroffene Adresse oder Datei, Schritte zum Nachvollziehen, mögliche Auswirkung. Keine echten
  Kundendaten abrufen oder verändern.
- Vorgehen des Betreibers bei akuter Gefahr: Shop vom Netz nehmen (`docker compose stop caddy` bzw.
  `systemctl stop shop-app`) oder Verkäufe über den Not-Aus stoppen ([OPERATIONS.md](OPERATIONS.md)),
  Protokolle sichern, Geheimnisse erneuern, beheben. Bei Verletzung personenbezogener Daten Meldepflicht
  (72 Stunden, Art. 33 DSGVO) prüfen.
