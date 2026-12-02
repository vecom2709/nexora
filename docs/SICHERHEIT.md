# Sicherheit

Drei Teile: was die Anwendung selbst umsetzt (mit Verweis auf die Stelle im Code), was der Betreiber tun
muss, und was bewusst oder noch nicht abgedeckt ist.

> Dieses Dokument beschreibt den Stand des Codes. Es ist **kein Prüfbericht**: Ein unabhängiger
> Sicherheitstest (Penetrationstest) hat nicht stattgefunden. Die eigentliche Sicherheits- und Steuerprüfung
> ist für Phase 4 vorgesehen ([FORTSCHRITT.md](FORTSCHRITT.md)).

## 1. Umgesetzte Maßnahmen

### Zahlung

| Maßnahme | Beleg |
|---|---|
| Kartendaten berühren den Server nie: Zahlung auf der Seite von Stripe (Checkout mit Weiterleitung) | `src/server/payments/index.ts` (`createCheckoutSession`) |
| **Live-Riegel:** Live-Schlüssel werden nur mit `STRIPE_LIVE_MODE_CONFIRMED=true` akzeptiert; die Prüfung läuft bei jedem Aufruf | `src/server/payments/client.ts` (`getStripe`, `stripeMode`) |
| Webhook nur mit gültiger Stripe-Signatur über den unveränderten Rohtext | `src/app/api/stripe/webhook/route.ts`, `src/server/payments/index.ts` (`handleWebhook`) |
| Jede Webhook-Meldung wird anhand ihrer Kennung nur einmal verarbeitet; Meldungen im falschen Modus (Test/Live) werden verworfen | `src/server/payments/index.ts` (Tabelle `stripe_events`, `livemode_mismatch`) |
| Der gezahlte Betrag wird mit der Bestellung verglichen; Abweichung → Audit-Eintrag und Hinweis an den Administrator | `src/server/payments/index.ts` (`onSessionPaid`, `payment.amount_mismatch`) |
| Preise und Summen werden serverseitig berechnet, nicht vom Browser übernommen | `src/server/checkout/place-order.ts`, `src/server/payments/line-items.ts` |
| Webhook-Antworten enthalten keine Fehlerdetails | `src/app/api/stripe/webhook/route.ts` |

### Anmeldung und Konten

| Maßnahme | Beleg |
|---|---|
| Passwörter mit scrypt (N=32768, r=8, p=1, 16 Byte Salt, 64 Byte Schlüssel), Vergleich in konstanter Zeit | `src/server/auth/password.ts` |
| Mindestlänge 10 Zeichen (Kunden) bzw. 12 Zeichen (Verwaltung) | `src/server/auth/password.ts` (`assertPasswordPolicy`) |
| Gleich lange Antwortzeit auch bei unbekannter E-Mail-Adresse (Schutz gegen Konten-Ausspähung) | `src/server/auth/password.ts`, `src/server/auth/login.ts` |
| Sperre nach 8 Fehlversuchen für 15 Minuten für jede Adresse, die in dieser Zeit gescheitert ist (das richtige Passwort von einer unauffälligen Adresse bleibt möglich, kein Aussperren fremder Konten); Rate-Limit je Adresse (30 / 15 min) und je Konto und Adresse (20 / 15 min) | `src/server/auth/login.ts`, `src/server/auth/rate-limit.ts` |
| Zwei-Faktor-Anmeldung (TOTP); 5 Versuche in 5 Minuten; ein Code gilt nur einmal | `src/server/auth/totp.ts`, `src/server/auth/login.ts` |
| TOTP-Geheimnisse verschlüsselt gespeichert (AES-256-GCM, Schlüssel per HKDF aus `APP_SECRET`) | `src/server/auth/crypto.ts` |
| Sitzungs-, Warenkorb-, Bestellzugriffs- und Einmal-Tokens stehen nur als SHA-256-Hash in der Datenbank | `src/server/auth/crypto.ts` (`hashToken`), `src/server/auth/sessions.ts`, `src/server/checkout/cart.ts`, `src/server/orders/views.ts` |
| Sitzungs-Cookie `__Host-session`: `HttpOnly`, `Secure`, `SameSite=Lax` (in Produktion) | `src/server/auth/sessions.ts` (`sessionCookieOptions`) |
| Sitzungsdauer Verwaltung: 12 Stunden ohne Aktivität, höchstens 7 Tage; Kunden: 30 Tage / höchstens 180 Tage; 2FA-Zwischenzustand 15 Minuten | `src/server/auth/sessions.ts` (`SESSION_POLICY`) |
| Rollen `owner`, `admin`, `staff`, `support`, `accounting`, `commercialista`, `customer` mit Berechtigungsmatrix (`src/lib/permissions.ts`); jede Verwaltungsaktion prüft die Berechtigung selbst (`requirePermission`), nicht nur das Layout | `src/server/auth/sessions.ts`, Aktionen unter `src/app/admin/**` |
| Administrator wird nur über die Kommandozeile angelegt; Passwort wird nie ausgegeben; bestehende Sitzungen enden bei Passwortwechsel | `scripts/create-admin.ts` |
| Rate-Limits für Registrierung, Passwort-Zurücksetzen, Rechnungsabruf, Datenexport | `src/server/auth/registration.ts`, Route Handler unter `src/app/[locale]/**` |
| `APP_SECRET` mit mindestens 32 Zeichen ist im Produktivmodus Pflicht: Worker und Einrichtung (`setup`/Compose-Dienst `migrate`) brechen beim Start ab, der Shop beim ersten Ver-/Entschlüsseln (2FA, Lieferanten-Zugangsdaten) | `src/lib/env.ts` (`appSecret`), `scripts/worker.ts`, `scripts/setup.ts` |

### Anfragen und Browser

| Maßnahme | Beleg |
|---|---|
| Content-Security-Policy mit Nonce je Anfrage und `strict-dynamic`; keine fremden Skript- oder Verbindungsziele; `frame-ancestors 'none'`; Formulare nur an die eigene Adresse und Stripe Checkout | `src/proxy.ts`, `src/lib/ui/csp.ts` |
| Weitere Schutzheader: HSTS (2 Jahre, in Produktion), `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy` | `next.config.ts` |
| Verwaltung: `X-Robots-Tag: noindex`, `Cache-Control: no-store`; Verwaltung, API und persönliche Bereiche in `robots.txt` ausgeschlossen | `src/proxy.ts`, `src/lib/ui/routes.ts`, `src/app/robots.ts` |
| CSRF: Server Actions prüft Next.js (Herkunft gegen Host); Route Handler mit Cookie-Anmeldung prüfen Herkunft und Host gegen `APP_URL` | `src/server/auth/request.ts` (`assertSameOrigin`) |
| Besucheradresse aus `X-Forwarded-For` wird nur mit `TRUST_PROXY=true` ausgewertet (sonst fälschbar) | `src/server/auth/request.ts` (`clientIpFromHeaders`) |
| Cron-Endpunkt: ohne `CRON_SECRET` abgeschaltet (503); Vergleich des Geheimnisses in konstanter Zeit; im Docker- und nginx-Setup von außen gesperrt | `src/app/api/cron/route.ts`, `deploy/Caddyfile`, `deploy/nginx.conf.example` |
| Health-Endpunkt gibt nur `ok`/`unavailable` zurück, keine Version, keine Fehlermeldung | `src/app/api/health/route.ts` |
| `X-Powered-By` abgeschaltet | `next.config.ts` (`poweredByHeader: false`) |
| Eingaben werden serverseitig mit zod geprüft; Datenbankzugriffe über Drizzle mit Parametern (keine zusammengesetzten SQL-Texte) | Module unter `src/server/**` |

### Lieferanten-Feeds und Daten

| Maßnahme | Beleg |
|---|---|
| Feed-Abruf nur an öffentlich erreichbare Adressen (private, Loopback- und Metadaten-Bereiche gesperrt), mit Zeitlimit 60 s, Größenlimit 50 MB, höchstens 3 Weiterleitungen | `src/server/suppliers/net/safe-fetch.ts` |
| Audit-Log für Verwaltungsaktionen; Passwörter, Geheimnisse und Tokens werden vor dem Schreiben unkenntlich gemacht | `src/server/auth/audit.ts` (`sanitizeAuditData`) |
| DSGVO: Datenauskunft und Löschung/Anonymisierung von Kundenkonten | `src/server/auth/gdpr.ts` |
| Abgelaufene Sitzungen, Tokens, Rate-Limit-Einträge und alte Warenkörbe werden täglich gelöscht | `src/server/jobs/maintenance.ts` |
| Mailversand im Produktivmodus über verschlüsselte Verbindung zum Mailserver: Port 465 = TLS ab Verbindungsaufbau (immer); jeder andere Port = STARTTLS, das in Produktion erzwungen wird (`requireTLS`). **Ausnahme:** Lautet `SMTP_HOST` exakt `localhost`, `127.0.0.1` oder `::1` (Relay auf demselben Rechner), wird STARTTLS nicht erzwungen – es wird nur genutzt, wenn das Relay es anbietet, sonst geht die Mail im Klartext an das lokale Relay. Andere Schreibweisen (z. B. `LOCALHOST`, `[::1]`, der eigene Hostname) fallen nicht unter die Ausnahme. Außerhalb des Produktivmodus wird STARTTLS nie erzwungen. | `src/server/email/index.ts` (`getTransport`: `secure`, `requireTLS`) |

### Betriebsumgebung (Vorlagen in diesem Projekt)

| Maßnahme | Beleg | Geprüft? |
|---|---|---|
| Container läuft als Benutzer `node`, nicht als root; keine Geheimnisse im Image (`.env` vom Bau ausgeschlossen) | `Dockerfile`, `.dockerignore` | nein |
| Datenbank ohne offenen Port, nur im internen Netz; alle Linux-Capabilities entzogen, `no-new-privileges`; Worker mit schreibgeschütztem Dateisystem | `docker-compose.yml` | nein |
| Keine Passwörter in eingecheckten Dateien; Compose bricht ab, wenn `POSTGRES_PASSWORD`, `SHOP_DOMAIN` oder `ACME_EMAIL` fehlen | `docker-compose.yml` | nur Syntax |
| HTTPS mit automatischem Zertifikat; Caddy überschreibt `X-Forwarded-*` von Besuchern | `deploy/Caddyfile` | nein |
| systemd-Dienste mit eigenem Benutzer und Härtung (`ProtectSystem=strict`, `NoNewPrivileges`, `PrivateTmp` …) | `deploy/systemd/*.service` | nein |
| Sicherungen mit Rechten 600 (`umask 077`), Prüfsumme, Passwort nicht in der Prozessliste; Wiederherstellung nur nach Rückfrage | `scripts/backup.sh`, `scripts/restore.sh` | eingebettete Datenbank: ja; PostgreSQL: nein |
| CI ohne Geheimnisse und ohne Deployment, nur Leserechte | `.github/workflows/ci.yml` | nein |

---

## 2. Pflichten des Betreibers

1. **HTTPS.** Der Shop darf öffentlich nur über HTTPS erreichbar sein. Variante B bringt Caddy mit; bei
   Variante C Caddy oder nginx davor. Ohne HTTPS funktioniert die Anmeldung nicht (Cookie nur über sichere
   Verbindung) – das ist Absicht.
2. **Geheimnisse.** Die `.env` enthält alles Schützenswerte (`APP_SECRET`, `CRON_SECRET`, Stripe-Schlüssel,
   SMTP-Passwort, Datenbankpasswort). Rechte `600`, nie einchecken, nie per Mail oder Chat verschicken, Kopie im
   Passwortmanager. Bei Verdacht auf Abfluss: Stripe-Schlüssel im Dashboard erneuern (rollen), SMTP- und
   Datenbankpasswort ändern, `CRON_SECRET` ersetzen. `APP_SECRET` nur im Notfall ersetzen – danach müssen alle
   Verwaltungskonten 2FA neu einrichten.
3. **`TRUST_PROXY` richtig setzen.** `true` nur, wenn wirklich ein eigener Proxy davorsteht, der
   `X-Forwarded-For` überschreibt (Caddy, nginx nach Vorlage). Steht der Shop direkt im Netz und der Wert ist
   `true`, kann jeder Besucher seine Adresse fälschen und Rate-Limits umgehen. Der Port 3000 des Shops darf
   nie direkt aus dem Internet erreichbar sein.
4. **Updates.** Betriebssystem, Docker bzw. Node.js und PostgreSQL sowie die Abhängigkeiten des Shops aktuell
   halten. Monatlich `npm audit` ansehen; Sicherheitsupdates von Next.js zeitnah einspielen.
5. **2FA.** Für jedes Verwaltungskonto aktivieren. Jede Person erhält ein eigenes Konto; Mitarbeiter die Rolle
   `staff`, nicht `admin`. Konten ausgeschiedener Personen sofort sperren.
6. **Backups.** Tägliche Sicherung, verschlüsselte Kopie außer Haus, `.env` getrennt gesichert,
   Wiederherstellung vierteljährlich geübt ([INSTALLATION.md](INSTALLATION.md)).
7. **Server absichern.** Firewall: von außen nur 80, 443 und SSH. SSH nur mit Schlüssel, kein Root-Login mit
   Passwort. Automatische Sicherheitsupdates des Betriebssystems einschalten.
8. **Stripe-Konto.** 2FA im Stripe-Konto, eingeschränkte Teamrollen, Benachrichtigungen für
   Zahlungsstreitigkeiten. Live-Schaltung nur durch den Betreiber ([STRIPE.md](STRIPE.md)).
9. **Protokolle ansehen.** Audit-Log und Automatisierung regelmäßig prüfen ([BETRIEB.md](BETRIEB.md)).
   Der Shop alarmiert nicht von selbst bei Ausfall – eine externe Überwachung auf `/api/health` einrichten.
10. **Datenschutz.** Verzeichnis der Verarbeitungstätigkeiten, Auftragsverarbeitungsverträge (Hosting, Stripe,
    Mailanbieter, Lieferanten), Meldewege bei Datenpannen (72 Stunden) liegen beim Betreiber.

---

## 3. Bekannte Grenzen

- **Kein unabhängiger Sicherheitstest.** Die Maßnahmen oben sind aus dem Code belegt und teilweise durch
  automatische Tests abgedeckt, aber nicht von Dritten geprüft.
- **Betriebsumgebung ungeprüft.** Docker-Image, Compose, Caddy, nginx und systemd-Units wurden nie gestartet
  (auf dem Entwicklungsrechner gab es kein Docker). Ob z. B. der Container wirklich nicht als root läuft und
  Caddy die Besucheradresse korrekt weitergibt, zeigt erst die Prüfliste in [INSTALLATION.md](INSTALLATION.md).
- **Kein echter PostgreSQL-Server, kein echtes Stripe, kein echter SMTP-Versand** wurden bisher verwendet;
  getestet wurde gegen die eingebettete Datenbank und nachgebildete Dienste.
- **Eingebettete Datenbank (Variante A)** hat keine Sperre gegen gleichzeitigen Zugriff zweier Programme
  und keine Zugriffskontrolle außer den Dateirechten. Nicht für den öffentlichen Betrieb.
- **Bildoptimierung für beliebige HTTPS-Hosts.** `next.config.ts` erlaubt Produktbilder von jedem
  HTTPS-Host (`remotePatterns` mit `**`), weil Lieferanten wechselnde Bildserver nutzen. Der Endpunkt
  `/_next/image` lädt damit auf Anfrage Bilder von beliebigen HTTPS-Adressen und kann als Bild-Proxy
  missbraucht werden (Last, Bandbreite). Sobald die Bildserver der Lieferanten feststehen, die Liste auf
  diese Hosts einschränken.
- **`style-src 'unsafe-inline'`** ist in der Content-Security-Policy erlaubt (für Inline-Stile der
  Oberfläche). Skripte sind davon nicht betroffen.
- **Rate-Limit ohne Proxy.** Mit `TRUST_PROXY=false` kennt der Shop die Besucheradresse nicht; dann gelten
  gemeinsame, großzügigere Zähler für alle Besucher und zusätzlich die Zähler je Konto. Ein Angreifer kann
  so die Anmeldung für alle kurzzeitig ausbremsen. Ohne erkennbare Adresse gibt es auch keine
  „unauffällige“ Adresse: die Kontosperre sperrt dann wie früher alle Anmeldungen für 15 Minuten. Die Rate-Limits liegen in der Datenbank und schützen
  nicht vor Überlastungsangriffen (DDoS) – dafür ist ein vorgeschalteter Dienst nötig.
- **Keine Verschlüsselung der Datenbank auf der Platte** und keine Verschlüsselung der Sicherungsdateien
  durch die Skripte. Kundendaten (Namen, Anschriften, Bestellungen) liegen im Klartext in der Datenbank;
  verschlüsselt sind nur die TOTP-Geheimnisse. Festplattenverschlüsselung und Verschlüsselung der
  Außer-Haus-Kopie sind Sache des Betreibers.
- **Verbindung zur Datenbank.** In Variante B und C läuft sie unverschlüsselt über das interne Netz bzw.
  `127.0.0.1`. Liegt die Datenbank auf einem anderen Rechner, `?sslmode=require` an `DATABASE_URL` anhängen
  und das Verhalten prüfen (nicht getestet).
- **Lokales Mail-Relay ohne Verschlüsselungszwang.** Mit `SMTP_HOST` = `localhost`, `127.0.0.1` oder `::1`
  erzwingt der Shop kein STARTTLS (Abschnitt 1, „Lieferanten-Feeds und Daten“). Die Strecke zum Relay bleibt
  dann auf dem Rechner, aber alles, was das Relay danach weiterleitet, liegt außerhalb der Kontrolle des Shops:
  Das Relay muss selbst verschlüsselt an den nächsten Mailserver übergeben. Praktisch betrifft die Ausnahme
  nur Variante A und C (Shop und Relay auf demselben Rechner). In Variante B meint `localhost` den
  Shop-Container selbst; ein Relay auf dem Host oder in einem anderen Container wird über einen anderen Namen
  angesprochen, die Ausnahme greift nicht, und ohne STARTTLS am Relay schlägt der Versand in Produktion fehl.
  Wer Klartext zum lokalen Relay vermeiden will, nutzt Port 465 (TLS ab Verbindungsaufbau, keine Ausnahme)
  oder ein Relay, das STARTTLS anbietet.
- **Audit-Log** liegt in derselben Datenbank wie die übrigen Daten und ist nicht manipulationssicher
  gegenüber jemandem mit Datenbankzugriff.
- **Kein Malware-Scan** für hochgeladene Feed-Dateien; sie werden als CSV/XML geparst, nicht ausgeführt.
- **Kein Schutz vor automatisierten Bestellungen** (kein CAPTCHA). Unbezahlte Bestellungen reservieren Bestand
  bis zum Ablauf der Frist; ein Angreifer könnte so Bestand vorübergehend blockieren.
- **HSTS mit `preload`** wird gesendet. Wer die Domain später ohne HTTPS nutzen will (auch Subdomains),
  kann das nicht mehr ohne Weiteres.
- **Rechts- und Steuerinhalte** (Rechtstexte, Steuersätze, FatturaPA) sind nicht fachlich abgenommen –
  siehe [FORTSCHRITT.md](FORTSCHRITT.md).
- **Der CI-Workflow verwendet Aktionen über Versions-Tags** (`actions/checkout@v4`, `actions/setup-node@v4`),
  nicht über feste Commit-Kennungen.

## Sicherheitslücke gefunden?

Nicht öffentlich melden. Shop bei akuter Gefahr vom Netz nehmen (`docker compose stop caddy` bzw.
`systemctl stop shop-app`), Protokolle sichern, Geheimnisse erneuern (Abschnitt 2, Punkt 2), dann beheben.
