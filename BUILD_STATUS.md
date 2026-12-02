# NEXORA – Smart Shopping · Build-Status

Lebendes Dokument. Wird nach jeder Phase aktualisiert, damit die Arbeit nach einer Unterbrechung nahtlos
weitergeht. „Geprüft“ heißt: mit Befehl ausgeführt, nicht nur geschrieben. Ausführliches Protokoll der
früheren Phasen: [docs/FORTSCHRITT.md](docs/FORTSCHRITT.md).

Branch: `nexora-1.0` (Basis: geprüfter Stand nach Phase 4 vom 01.12.2026).

## Statusbegriffe (Abnahme)

| Begriff | Bedeutung |
|---|---|
| **technisch getestet** | Code vorhanden, automatisierte Tests grün, im lokalen Shop ausprobiert |
| **produktionsbereit** | zusätzlich Betrieb, Sicherheit und Doku geprüft; braucht nur noch Zugangsdaten |
| **tatsächlich verbunden** | mit echtem Konto des Betreibers verbunden und erfolgreich aufgerufen |
| **nicht freigeschaltet** | bewusst gesperrt bis zur Freigabe des Eigentümers (z. B. LIVE-Zahlungen, SdI, F24) |

## Architekturentscheidung (02.12.2026)

Der Auftrag empfiehlt Next.js + TypeScript + PostgreSQL und eine Commerce-Engine wie Medusa, „sofern nach
technischer Prüfung sinnvoll“. Entscheidung: **eigene Commerce-Schicht beibehalten, kein Medusa.**

- Der vorhandene Kern (Katalog, Warenkorb, Kasse, Stripe Checkout mit Webhooks und Idempotenz, Bestellungen,
  Lieferantenbestellungen, italienische Buchhaltung mit FatturaPA/OSS/Corrispettivi, Job-Warteschlange,
  Sicherheit, 915 Tests) ist geprüft. Medusa bringt keine italienische Steuerlogik mit; sie müsste
  vollständig nachgebaut und an Medusas Datenmodell angepasst werden.
- Medusa wäre ein zweiter Server (eigene Datenbank-Schemata, eigener Admin) – mehr Betriebsaufwand ohne
  fachlichen Gewinn.
- Rust: geprüft, nicht eingesetzt (Datenbank- und Netzwerklast, kein rechenintensiver Pfad).

## Abgleich Auftrag ↔ Bestand

Legende: ✅ vorhanden und geprüft · 🟡 teilweise · ⬜ fehlt · 🔒 nur mit Konto/Freigabe des Betreibers

| Nr. | Bereich | Stand vor NEXORA | Neu in NEXORA 1.0 |
|---|---|---|---|
| 01 | Installation, Docker, Migrationen, Backups, Admin, HTTPS-Vorlagen | ✅ | Ein-Kommando-Installation (Windows/Linux), Fehlerprotokoll und Systemstatus in der Verwaltung |
| 02 | Design | 🟡 eigenes Designsystem | NEXORA-Palette und -Logo, einheitlich für Shop, Konto, Verwaltung, E-Mails |
| 03 | Shop | 🟡 Katalog, Suche, Varianten, Warenkorb, Gast, Registrierung, Rabatte, SEO | Filter, Wunschliste, Vergleich, Bestseller aus echten Verkäufen, verwandte Produkte, Bewertungen nur aus verifizierten Bestellungen, Retoureninfos, 13 Kategorien |
| 04 | Product Finder | ⬜ | Opportunity Score 0–100 aus Lieferantenfeeds und eigenen Verkaufsdaten; fehlende Marktdaten als „unbekannt“ |
| 05 | Lieferanten | 🟡 CSV/XML-Feed, E-Mail/manuell, Adapter-Schnittstelle | Recherche BigBuy, CJ, Syncee, vidaXL, AliExpress, IT/DE-Großhandel; Kostenvergleich je Lieferant; Adapter nur für dokumentierte Schnittstellen 🔒 |
| 06 | Profit Engine | 🟡 Marge je Variante | Vollkostenrechnung, empfohlener Preis, Preisregeln je Kategorie, Mindestgewinn/-marge, automatische Deaktivierung |
| 07 | Product Publisher | ⬜ | Veröffentlichung nur bei erfüllten Qualitäts-, Rechts-, Sicherheits- und Rentabilitätsregeln; Freigabemodus |
| 08 | Stripe | ✅ Checkout, Webhooks, Erstattungen, Gebühren, Live-Riegel | Guthaben, Auszahlungen, Auszahlungsabgleich, Chargebacks/Radar-Status in der Verwaltung 🔒 |
| 09 | Bestellautomatik | 🟡 Zahlung → Lieferantenbestellung → Sendung | Prüfung Bestand/Einkaufspreis/Deckungsbeitrag/Liquidität/Ausgabenlimits vor jeder Lieferantenbestellung |
| 10 | Kundenportal | 🟡 Bestellungen, Belege, Adressen, Datenschutz, Passwort | Retouren, Reklamationen, Support-Tickets mit Verlauf, Wunschliste, Spracheinstellung |
| 11 | Verwaltung | 🟡 nur Deutsch, Rollen staff/admin | Deutsch **und** Italienisch; Rollen Eigentümer, Administrator, Buchhaltung, Kundenservice, Commercialista; Kunden, Retouren, Reklamationen, Kundenservice, Stripe, Bank, Marketing, Sicherheit, Backups, Fehlerprotokolle |
| 12 | Finanzen | 🟡 Journal, GuV, Exporte CSV | Tages-/Wochen-/Monats-/Jahresansicht, PDF/CSV/Excel, Änderungshistorie, gesperrte Perioden |
| 13 | Italienische Steuern | 🟡 Forfettario/Ordinario, OSS, FatturaPA, Corrispettivi | Steuerkalender, F24-Vorbereitung, INPS-Schätzung, Rücklagen, Commercialista-Zugang; Übermittlungen im Vorbereitungsmodus 🔒 |
| 14 | Cashflow | ⬜ | Bezahlt / Stripe ausstehend / verfügbar / unterwegs / auf dem Konto; Rücklagen; Liquiditätssperre; Tages-/Monatslimits; Kontoauszug-Import (CSV, CAMT.053) |
| 15 | Marketing | 🟡 Sitemap, Rabattcodes | Google-Merchant-Feed, Warenkorbabbruch-Mails (nur mit Einwilligung), Kampagnen, Social-Media-Textvorlagen, Produktperformance 🔒 für Plattform-Veröffentlichung |
| 16 | Kundenservice | ⬜ | Regelbasierter Assistent (it/de/en), Ticketsystem, Telegram-Benachrichtigung 🔒, WhatsApp vorbereitet 🔒 |
| 17 | Compliance | 🟡 Rechtstexte, Cookie-Hinweis | GPSR-Felder (Hersteller, EU-Verantwortlicher, Warnhinweise, CE), automatische Sperre bei fehlenden Pflichtangaben |
| 18 | Control Center | ⬜ | MANUAL / SEMI-AUTOMATIC / AUTOPILOT, Not-Aus (Lieferantenbestellungen, Verkäufe, Werbung), Limits, Ereignisprotokoll |
| 19 | Dashboard | 🟡 Kennzahlen | Echtzeitkennzahlen, Liquidität, Rücklagen, Prognosen (gekennzeichnet), Handlungsempfehlungen |
| 20 | Sicherheit | ✅ 2FA, scrypt, Sitzungen, Rate-Limits, CSP, CSRF, Verschlüsselung, Audit | Rollenrechte fein, Abhängigkeitsscan (`npm audit`) in CI |
| 21 | Abnahme | 🟡 915 Tests, Browser-Durchlauf | Abnahmeprotokoll, Stripe-Testmodus 🔒 (Testschlüssel fehlt) |
| 22 | Kosten | ⬜ | COSTS.md |
| 23 | Installation Center | 🟡 Einrichtungsliste | Geführte Ersteinrichtung in der Verwaltung mit Fortschritt |
| 24 | Pflichtdateien | 🟡 | README, INSTALL, ARCHITECTURE, SECURITY, OPERATIONS, COSTS, BUILD_STATUS, GO_LIVE_CHECKLIST, .env.example, docker-compose.yml |

## Was ohne den Betreiber nicht geht (ehrlich gekennzeichnet)

- **Echte Zahlungen, Guthaben, Auszahlungen:** brauchen das Stripe-Konto. Ohne Schlüssel bleibt die Kasse gesperrt.
- **Lieferanten-APIs:** BigBuy, CJ, Syncee, vidaXL usw. verlangen ein Händlerkonto, teils kostenpflichtig. Es
  werden keine Verbindungen vorgetäuscht; Adapter gelten bis zum ersten erfolgreichen Aufruf als „nicht verbunden“.
- **Marktdaten (Suchtrends, Wettbewerb):** kein freier offizieller Zugang ohne Konto; solche Werte stehen als „unbekannt“.
- **Bank:** Open-Banking-Anbieter sind meist kostenpflichtig; Abgleich daher über importierte Kontoauszüge.
- **WhatsApp, Social Media, Google Merchant Center:** brauchen Geschäftskonten der Plattformen.
- **SdI-Übermittlung, F24-Zahlung:** nur über autorisierte Kanäle; bis zur Freigabe Vorbereitungsmodus.
- **24/7-Betrieb:** braucht einen dauerhaft erreichbaren Server; es wird kein Hosting-Vertrag abgeschlossen.

## Phasen NEXORA 1.0

| Phase | Inhalt | Stand |
|---|---|---|
| N1 | Abgleich, Architekturentscheidung, Branch | ✅ 02.12.2026 |
| N2 | Schema, Migration, Modulverträge für alle neuen Bereiche | ✅ 02.12.2026 (Migration 0003_nexora, siehe docs/MODUL-API.md "NEXORA-Grundlage") |
| N3 | Neue Module und Oberflächen parallel (getrennte Pfade) | ✅ 02.12.2026 – 8 Bereiche: brand, storefront, service, products, control, finance, marketing, ops |
| N4 | Lieferantenrecherche mit Quellen | ✅ 02.12.2026 – [docs/LIEFERANTEN.md](docs/LIEFERANTEN.md), [docs/KOSTEN-QUELLEN.md](docs/KOSTEN-QUELLEN.md) |
| N5 | Gesamtprüfung: tsc, Tests, Build, Browser | ✅ 02.12.2026 – tsc 0, ESLint 0, 1535/1535 Tests, next build OK, drizzle-kit ohne Änderungen, Browser-Durchgang (Shop 19 Seiten, Verwaltung 49 Seiten, DE/IT, Chat) |
| N6 | Prüfwelle (Sicherheit, Steuer, Ablauf, UI) und Behebung | ✅ 02.12.2026 – 36 Befunde, 35 bestätigt und behoben (3 kritisch), 1 verworfen; Omnibus-Preis-Historie; feine Rechte für alle Altseiten |
| N7 | Pflichtdokumente, Kostenübersicht, Abnahmeprotokoll, Go-Live-Checkliste | ✅ 02.12.2026 – README, INSTALL, ARCHITECTURE, SECURITY, OPERATIONS, COSTS, GO_LIVE_CHECKLIST, ACCEPTANCE |

## Protokoll N5 (02.12.2026)

- Nach N3: tsc 0 Fehler, 39 von 1429 Tests rot. Ursachen: (1) neue Regel „ohne GPSR-Prüfung nicht kaufbar“ –
  Testprodukte hatten complianceStatus „missing“; (2) Control Center sperrt automatische Lieferantenbestellungen
  im sicheren Grundzustand (Modus manuell, Limits 0, Bestand/Liquidität unbekannt); (3) Registry-Test erwartete
  einen Jobtyp ohne Handler, der inzwischen registriert ist.
- Behebung nur in Testdaten, nicht in der Fachlogik: Testprodukte gelten als geprüft; die Integrationswelt
  läuft im Autopilot mit bekannter Liquidität und Feed-Lieferanten mit frischem Bestand; Stripe-Ersatz kennt
  Guthaben, Auszahlungen und Disputes (leeres Testkonto). Ergebnis: 1429/1429 grün, tsc 0, ESLint 0.
- Wichtig für den Betrieb: Ohne Feed bzw. Bestandsabfrage ist der Bestand „unbekannt“ – der Autopilot
  übermittelt dann nichts automatisch, die Bestellung wartet auf Freigabe in der Verwaltung.

### N5 Teil 2 – Integration und Abnahme im Browser (02.12.2026)

- Integrationshinweise der 8 Bereiche in 4 getrennten Dateigruppen umgesetzt (Shell/Verwaltung, Shop-Oberfläche,
  Server-Verdrahtung, Schema). Neue Migration `drizzle/0004_nexora_integration.sql`:
  - `ledger_entries`: `reversal_of_id`, `correction_reason`, DB-Trigger verbietet UPDATE/DELETE (revisionssicheres Journal)
  - `bank_imports`: Schlusssaldo; `purchase_orders`: Freigabevermerk; `products.image_rights`
- Verkaufs-Not-Aus wirkt in der Kasse; GPSR-Erstprüfung läuft in `npm run setup`; Feed-Artikel ohne Treffer
  landen im Produktfinder; neue Mailvorlagen (Kundenservice, Bewertungsanfrage, Newsletter-Bestätigung,
  Warenkorb-Erinnerung, Einladung Verwaltung); Fehler toter Jobs landen im Fehlerprotokoll.
- Verwaltung: Navigation nach Rolle ohne tote Links (Test prüft jede Seite), Startseite für alle Verwaltungsrollen
  mit Installation Center und Betriebszustand; neue Berechtigung `system.write`; Änderungen am Control Center aus
  den Einstellungen stehen im Ereignisprotokoll; Titel und `lang` in der gewählten Verwaltungssprache.
- Skripte (`setup`, `worker`, `admin:create`) lesen jetzt `.env` wie der Server (`scripts/load-env.ts`).
- Browser-Befunde behoben: Badge-Überlauf im Dashboard; Assistent hielt „Quanto costa la spedizione?“ für eine
  Bestellabfrage – beantwortet allgemeine Versandfragen jetzt aus den aktiven Versandtarifen (ohne Tarif: Weiterleitung).

Offene Punkte (für N6/N7 bzw. den Betreiber):
- Bestellungen, Versand, Rabatte, Lieferanten, Lieferantenbestellungen prüfen noch `requireStaff`
  (für Buchhaltung ausgeblendet) – Umstellung auf feine Rechte in N6.
- Schema-Wünsche zurückgestellt: Lieferantenkonditionen als Spalten, Wechselkurstabelle, Rabatt je Preisregel,
  MPN, Verfügbarkeitsdatum, IP-Hash der Einwilligung, Volltext-/Trigramm-Indizes.
- fr/es/it-Texte sind eigene Übersetzungen; Codici tributo, Fristen und INPS-Werte sind vom Commercialista zu bestätigen.
- Im lokalen Bestand heißt der Shop noch „Shop“ (Einstellung aus der früheren Einrichtung) – in der Verwaltung
  unter Einstellungen → Shop auf „NEXORA“ änderbar; neue Installationen starten mit „NEXORA“.
- Das vorhandene Testprodukt ist wegen fehlender GPSR-Angaben gesperrt (gewollt).

## Protokoll N6 (02.12.2026)

Fünf unabhängige Prüfer (nur lesend) – Sicherheit, Steuer/Finanzen, Bestell- und Automatikablauf, Oberfläche,
Betrieb –, jeder Befund von einem zweiten Agenten gegengeprüft. 36 Befunde, 35 bestätigt, 1 verworfen (Backup-
Abbruch wird bereits als toter Job gemeldet). Alle 35 mit Regressionstest behoben, u. a.:

- **Kritisch:** Retouren-Erstattung zog den Rabatt doppelt ab; Vollerstattung samt Versand trotz nur beantragter
  anderer Retouren; Rückzahlung einer spät bezahlten, stornierten Bestellung wurde als Erstattung ohne Verkauf
  gebucht (Umsatz/OSS zu niedrig).
- **Sicherheit:** Gast-Ticket-Link nur noch per Mail; Chat gibt ohne Anmeldung/Bestell-Token keine Bestelldetails
  heraus (Limit je Bestellnummer); keine frei wählbaren Texte in Mails an unbestätigte Adressen; Google-Feed nur
  mit freigegebenen Produkten; „Keine Berechtigung“ auch im Produktivbuild erkennbar.
- **Steuer/Finanzen:** F24-Guthaben und Überzahlungen werden vorgetragen; Rücklage zählt nur passende
  Steuerzahlungen; ausländische USt bleibt Kostenbestandteil; Verkauf mit Zahlungsdatum gebucht; Periodensperre
  gegen gleichzeitiges Buchen abgesichert; Stripe-Gebühr in gesperrter Periode wird im offenen Monat gebucht;
  Bankimport ohne Doppelungen, manueller Abgleich mit Betragsprüfung; Testmodus-Daten getrennt von LIVE.
- **Ablauf:** gescheiterter Feedabgleich gilt nicht mehr als frisch; Bestand und Deckungsbeitrag vor der
  Lieferantenbestellung ohne Doppelabzug; Liquidität zählt übermittelte Lieferantenbestellungen bis zum Kontoauszug.
- **Omnibus (EU 2019/2161):** neue Tabelle `price_history` (Migration 0005); Streichpreise nur mit belegtem
  30-Tage-Tiefstpreis – nach der Erstbefüllung frühestens ab 01.01.2027.
- **Betrieb:** Installations-, Sicherungs- und Wiederherstellungsskripte korrigiert (u. a. keine Empfehlung mehr,
  die `.env` zu löschen; Windows-Installation nennt die Cron-Schleife statt des Workers neben PGlite).
- **Rechte:** Altseiten (Bestellungen, Versand, Rabatte, Lieferanten, Lieferantenbestellungen) mit feinen Rechten;
  Kundenservice darf Bestellungen pflegen, Erstattungen nur Eigentümer/Administrator.

Endprüfung: tsc 0, ESLint 0, 1628/1628 Tests, `next build` ohne Warnungen, drizzle-kit ohne Änderungen,
Browser: Shop 19 Seiten (5 Sprachen), Verwaltung 48 Seiten, keine Serverfehler.

## Stand NEXORA 1.0 (02.12.2026)

Technisch abgeschlossen (N1–N7). Für den Echtbetrieb fehlen nur Schritte des Betreibers – siehe
[GO_LIVE_CHECKLIST.md](GO_LIVE_CHECKLIST.md) und [ACCEPTANCE.md](ACCEPTANCE.md): Stripe-Testmodus mit eigenem
Testschlüssel, Lieferantenkonto und 20–30 geprüfte Produkte, Server/Domain, SMTP, Prüfung von Rechtstexten und
Steuerwerten, LIVE-Freigabe.
