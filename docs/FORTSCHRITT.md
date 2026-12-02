# Fortschritt

Stand wird nach jeder Phase aktualisiert. Geprüft heißt: mit Befehl ausgeführt, nicht nur geschrieben.

## Entscheidungen des Auftraggebers (30.11.2026)

- Neues Projekt, kein bestehender Code.
- Verkauf EU-weit.
- Lieferant noch offen → Anbindung über CSV-/XML-Feed, Bestellübermittlung per E-Mail oder manuell, Adapter-Schnittstelle für spätere API.
- Steuerregime nicht festgelegt → Forfettario und Ordinario umschaltbar in den Einstellungen.
- Hosting nicht festgelegt → Docker-Setup, läuft lokal auch ohne Docker mit eingebetteter Datenbank.
- Keine kostenpflichtigen Dienste, keine echten Abbuchungen, keine LIVE-Freischaltung ohne ausdrückliche Genehmigung.

## Phase 1 – Fundament (abgeschlossen, geprüft)

- Projekt angelegt, Abhängigkeiten installiert (Node 24, Next.js 16, Drizzle, Stripe SDK, Vitest).
- Datenbankschema mit 37 Tabellen, erste Migration `drizzle/0000_init.sql`.
- Datenbankzugriff für PostgreSQL und eingebettetes PGlite, Testdatenbank im Arbeitsspeicher.
- Modulverträge `src/server/contracts.ts`, Einstellungen mit Validierung.
- Geprüft: `npx vitest run` (2 Tests grün), `npx tsc --noEmit` (keine Fehler).

Hinweis zur Umgebung: Auf diesem Rechner fehlen Docker und PostgreSQL. Entwicklung und Tests laufen
deshalb gegen PGlite; das Docker-Setup kann hier nicht gestartet werden und ist bis zum ersten Lauf
auf einem Rechner mit Docker ungeprüft.

## Phase 2 – Fachmodule (abgeschlossen, geprüft)

Neun Bereiche parallel in getrennten Verzeichnissen: Steuer, Katalog, Checkout und Bestellungen, Stripe,
Buchhaltung, Lieferanten, Automatisierung und E-Mail, Sicherheit, Design-Grundlage.

- Geprüft nach dem Zusammenführen: `npx tsc --noEmit` ohne Fehler, `npx vitest run` mit 23 Dateien und
  517 Tests grün, `npx next build` erfolgreich.
- Die Module wurden in dieser Phase einzeln getestet, Nachbarmodule waren dabei ersetzt. Der durchgehende
  Ablauf über alle Module wird in Phase 3 getestet.
- Nicht geprüft: echter PostgreSQL-Server (nur PGlite), echte Stripe-Aufrufe, echter SMTP-Versand,
  echte VIES-Abfrage.
- Von den Agenten gemeldete Punkte, die fachlich gegengelesen werden müssen:
  - Die EU-Steuersatztabelle stammt aus dem Wissensstand des Modells (06/2026), nicht aus einem Abgleich
    mit der Datenbank der EU-Kommission.
  - Das FatturaPA-XML ist nicht gegen das offizielle XSD geprüft.
  - Die Abbildung von OSS-Verkäufen im FatturaPA folgt gängiger Praxis und ist nicht verbindlich bestätigt.
  - Übersetzungen (it, fr, es, en) sind nicht von Muttersprachlern gegengelesen.

## Phase 3 – Oberflächen und Integration (Welle am 01.12.2026 abgeschlossen, Gesamtprüfung offen)

Alle neun Aufträge sind durchgelaufen (nach zwei Unterbrechungen am 30.11.). Laut Bericht des
Integrationsauftrags: `npx tsc --noEmit` 0 Fehler, `npx vitest run` 46 Dateien / 857 Tests grün,
Migration 0001 passt zum Schema, `scripts/setup.ts` läuft; 25 durchgehende Integrationstests in `tests/`
ohne Modul-Ersatz (forfettario/ordinario, OSS, Reverse Charge, FatturaPA, Teil-/Vollerstattung).
Dabei behoben: Zahlungsstatus wurde nach Erstattungen nicht auf refunded gesetzt.

Noch nicht von der Hauptinstanz nachgeprüft: die Berichte der acht anderen Aufträge (Shop-Seiten,
Kasse, Konto, Rechtstexte, Verwaltung ×3, Deployment) stehen vollständig in der Ergebnisdatei des Laufs
(`ww5tx93ww.output` im Aufgabenordner der Sitzung). Nächster Schritt: Phase 4.

Unterbrochen am 01.12.2026 durch das Nutzungslimit des Kontos, direkt nach Abschluss der Welle.

Parallel: Shop-Seiten (Katalog, Warenkorb, Kasse, Bestellstatus), Kundenkonto, Rechtstexte, Verwaltung
(Handel, Lieferanten und Betrieb, Finanzen und Einstellungen), Backend-Integration mit durchgehenden
Tests, Installation und Deployment.

## Phase 4 – Integration und Prüfung (läuft, 01.12.2026)

Von der Hauptinstanz geprüft:
- `npx tsc --noEmit` 0 Fehler, `npx vitest run` 46 Dateien / 857 Tests grün, `npx next build` erfolgreich
  (alle Routen gebaut).
- `npm run setup` gegen die eingebettete Datenbank: Migrationen, 93 Steuersätze, Standard-Einstellungen,
  Einrichtungsliste. `npm run admin:create` mit Umgebungsvariablen.
- Im Browser (Dev-Server, PGlite): Startseite, Anmeldung Verwaltung, Firmendaten gespeichert, Versandtarif,
  Kategorie, Produkt mit Variante angelegt und aktiviert; im Shop Produktseite, In-den-Warenkorb (Toast,
  Zähler), Warenkorb, Kasse mit Versandtarif und Forfettario-Hinweis, Kategorie (fr), Suche (es),
  Rechtstexte (it, en), Kundenkonto; alle Verwaltungslisten und Einstellungsreiter; `/api/health`.
  Keine Konsolen- und keine Serverfehler.
- Nicht möglich ohne Stripe-Schlüssel: die Zahlung selbst. Die Kasse meldet korrekt „Bestellungen sind
  derzeit nicht möglich“ und sperrt den Bestellknopf, solange STRIPE_SECRET_KEY fehlt. Der Ablauf nach
  der Zahlung ist nur durch die Integrationstests (nachgebauter Stripe-Client) abgedeckt.

### Prüfwelle 1 (01.12.2026, abgeschlossen)

Sechs unabhängige Prüfer (Sicherheit, Steuer/Buchhaltung, Bestell-/Zahlungs-/Lieferantenablauf, Shop-Oberfläche,
Verwaltung, Installation/Betrieb) meldeten 30 Befunde; jeder Befund ab Schwere „medium“ wurde von einem
Skeptiker gegengeprüft (12 bestätigt, 0 widerlegt), dann je Bereich behoben, übergreifende Änderungen von
der Hauptinstanz. Danach: tsc 0 Fehler, vitest 49 Dateien / 887 Tests grün, ESLint 0 Meldungen, Build OK.

Behobene Befunde (mit Regressionstests):
- Sicherheit: DNS-Rebinding beim Lieferanten-Feed-Abruf (Adressprüfung jetzt im Verbindungsaufbau,
  `node:http(s)` mit gebundenem `lookup`); `disableTotp` löschte offene MFA-Sitzungen nicht.
- Steuer: OSS-Schwelle berücksichtigt jetzt Vorjahr und laufendes Jahr einschließlich der aktuellen
  Bestellung (Art. 59c MwStSystRL, „> Schwelle“); FatturaPA-`Imposta` je Satz wird auf die
  Gruppensumme abgestimmt (SdI-Prüfung 00421), für bereits gespeicherte Dokumente mit Ausgleichszeile;
  IVA-Liquidation zählt ausländische Umsatzsteuer aus Ausgaben nicht mehr als Vorsteuer.
- Ablauf: Erstattung einer Doppelzahlung setzt die Bestellung nicht mehr auf „refunded“ (neue Meldung
  `duplicate_payment_refunded`, `refundOrder` mit optionaler `paymentId`); Feed-Abgleich überschreibt
  reservierten Bestand nicht mehr; nach Stornierung einer von mehreren Lieferantenbestellungen wird der
  Versandstand neu bewertet (`orders.reevaluateShipmentState`).
- Shop: Kontobestellung zeigt bei forfettario/Reverse Charge keine „MwSt. 0 %“-Zeile mehr, sondern den
  Steuerhinweis.
- Betrieb: Shop, Worker und `setup`/`migrate` brechen in Produktion ohne gültiges `APP_SECRET` sofort ab
  (`src/instrumentation.ts`); `restore.sh` leert die Datenbank vor dem Einspielen (vorher automatische
  Sicherung) statt `pg_restore --clean`; Doku angepasst.

Von den Prüfern als korrekt bestätigt (Auszug): Sitzungen/Cookies/Rotation, Berechtigungsprüfung in allen
Server Actions und Route Handlern, CSRF-Schutz, CSP mit Nonce, Rate-Limits, Token-Handling,
AES-256-GCM-Verschlüsselung, Upload-Grenzen, Audit-Log, DSGVO; Steuerbehandlung je Fall, Cent-Rundung,
lückenlose Nummernkreise, FatturaPA-Struktur, Gutschriften, Journal; Stripe-Signaturprüfung und Idempotenz.

### Prüfwelle 2 (01.12.2026, abgeschlossen)

Alle 17 Befunde niedriger Schwere behoben, übergreifende Teile von der Hauptinstanz. Danach: tsc 0 Fehler,
vitest 51 Dateien / 915 Tests grün, ESLint 0 Meldungen, Build OK, `drizzle-kit generate` meldet keine
Schemaabweichung (neue Migration `drizzle/0002_indexes.sql`).

- Sicherheit: Proxy-Matcher repariert – wichtiger Nebenbefund: Next entfernt beim Übersetzen des Matchers
  Backslash-Escapes, der alte Ausdruck `.*\..*` wurde zu `.*..*` und schloss damit praktisch jeden Pfad
  vom Proxy aus (keine CSP, keine Admin-Schutzheader, keine Sprachweiterleitung im Produktions-Build). Der
  neue Matcher nutzt `[.]`, Test `src/proxy.test.ts` prüft über Nexts eigene Übersetzung; im Build
  (`.next/server/functions-config-manifest.json`) bestätigt. Konto-Sperre je auffälliger Adresse statt
  global (kein Aussperren fremder Konten), Rate-Limit je (Konto, IP).
- Steuer: OSS-Schwelle zählt nach gespeicherter Steuerbehandlung (B2B ohne gültige USt-IdNr. zählt mit);
  Länderpräfix der USt-IdNr. in Vorschau und Bestellung aus dem Rechnungsland.
- Ablauf: ablaufende Checkout-Session wird vor einer neuen per `expire` geschlossen; keine Gutschrift
  ohne Verkaufsdokument (Journal-Eintrag statt sterbendem Job); Job-Heartbeat (60 s) statt starrer
  15-Minuten-Sperre; fünf Indizes.
- Shop: OSS-Hinweis auf Bestellstatusseite, Fußzeilen-Preishinweis je Regime, Mengen-Obergrenze im
  Warenkorb mit klaren Fehlercodes, Kassen-Login mit Rücksprung, Versandart-Fehler per Tastatur
  erreichbar (Fokus + `aria-describedby`), `robots.txt` dynamisch (APP_URL zur Laufzeit).
- Verwaltung: Stornogrund von Lieferantenbestellungen sichtbar, Audit-Log-Datumsfilter in Europe/Rome,
  Admin-Login-Limit zählt nur Fehlversuche.
- Doku: SMTP-Verschlüsselungsregel mit Loopback-Ausnahme exakt beschrieben.

## Stand am Ende von Phase 4 (01.12.2026)

Technisch fertig und geprüft, soweit ohne externe Konten möglich. Für den Livegang fehlen ausschließlich
Dinge, die der Betreiber beisteuern muss (siehe Abschnitt „Offene Punkte für den Betreiber“).

### Offene Punkte für den Betreiber

1. Stripe: Test-Schlüssel eintragen und den Bestellablauf einmal mit Webhook-Weiterleitung im Testmodus
   durchspielen (am 02.12.2026 auf Wunsch des Auftraggebers verschoben; Stripe-Kommandozeile ist auf dem
   Entwicklungsrechner installiert, Ablauf: `STRIPE_SECRET_KEY=sk_test_…` in `.env`, Webhook-Schlüssel per
   `stripe listen --api-key … --print-secret`, Weiterleitung an `/api/stripe/webhook`, Testkarte 4242…); Live-Schlüssel erst nach ausdrücklicher Freigabe (`STRIPE_LIVE_MODE_CONFIRMED=true`).
2. SMTP-Zugang, Domain und `APP_URL`, Hosting-Variante (Docker/systemd/Einzelplatz) laut
   [INSTALLATION.md](INSTALLATION.md); Docker-Setup auf einem Rechner mit Docker erstmals starten (hier
   nicht möglich).
3. Lieferant: Feed-Zuordnung in der Verwaltung anlegen, sobald der Lieferant feststeht; API-Adapter bei
   Bedarf nach `docs/MODUL-API.md` (Abschnitt suppliers) ergänzen.
4. Fachliche Gegenprüfung durch Commercialista und Anwalt: EU-Steuersatztabelle, FatturaPA-XML gegen das
   offizielle XSD, OSS-Abbildung, Rechtstexte in fünf Sprachen (`docs/RECHTSTEXTE.md`), Übersetzungen.
5. Nur gegen PGlite getestet: Zeilensperren mit mehreren echten PostgreSQL-Verbindungen (parallele
   Worker) beim ersten Betrieb mit PostgreSQL beobachten.
