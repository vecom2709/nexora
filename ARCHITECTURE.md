# Architektur – NEXORA

Überblick über Aufbau, Module und Abläufe. Maßgeblich ist der Code; Schnittstellen der Module stehen in
[docs/MODUL-API.md](docs/MODUL-API.md) und `src/server/contracts.ts`, der Ursprungsaufbau in
[docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md).

## Stack

| Bereich | Technologie |
|---|---|
| Anwendung | Next.js 16 (App Router), React 19, TypeScript strict – ein Deployment für Shop, Verwaltung und API |
| Datenbank | PostgreSQL über Drizzle ORM; lokal und in Tests PGlite (eingebettetes PostgreSQL) |
| Zahlung | Stripe Checkout mit Weiterleitung und Webhooks (Kartendaten erreichen den Server nie) |
| Oberfläche | Tailwind CSS 4, eigene Komponenten; Shop it/de/en/fr/es (next-intl), Verwaltung de/it |
| Tests | Vitest gegen In-Memory-PGlite (echte Datenbank statt Mocks) |
| Betrieb | Docker Compose (db, migrate, app, worker, caddy) oder systemd; Windows lokal mit Cron-Schleife |

## Grundregeln

- Geld als Integer-Cent, Sätze in Basispunkten (`src/lib/money.ts`).
- Schema (`src/db/schema.ts`), Modulverträge (`src/server/contracts.ts`) und Rechte (`src/lib/permissions.ts`)
  werden nur zentral geändert.
- Module unter `src/server/<modul>/index.ts` sprechen über ihre Vertragsfunktionen miteinander.
- Alles nach einer Zahlung läuft über die Job-Warteschlange (Tabelle `jobs`) und ist idempotent.
- Journal revisionssicher: Ein Datenbank-Trigger verbietet UPDATE/DELETE auf `ledger_entries`; Korrekturen
  sind Gegenbuchungen (`reversal_of_id`, Migration `drizzle/0004_nexora_integration.sql`).
- Sicherer Grundzustand: Control Center im Modus `manual`, alle Limits 0 = automatisch nichts erlaubt.

## Module (`src/server`)

| Modul | Verantwortung |
|---|---|
| `settings` | Stammdaten, Steuerregime, Nummernkreise, Control-/Preis-/Rücklagen-/Benachrichtigungseinstellungen |
| `auth` | Anmeldung, Sitzungen, Rollen und Rechte, 2FA, Audit-Log, Rate-Limit, Verschlüsselung, DSGVO |
| `catalog` | Produkte, Varianten, Kategorien (13 Grundkategorien), Übersetzungen, Bestand |
| `checkout` | Warenkorb, Versand, Rabattcodes, Bestellanlage, Verkaufs-Not-Aus |
| `orders` | Statusmaschine, Nummernkreis, Kundenansicht, Bewertungsanfrage |
| `payments` | Stripe Checkout, Webhooks, Erstattungen, Gebühren, Live-Riegel |
| `stripe-account` | Guthaben, Auszahlungen, Disputes (Abgleich) |
| `suppliers` | Lieferanten, Feed-Import CSV/XML, Adapter, Lieferantenbestellungen, Sendungen, Tracking |
| `pricing` | Profit Engine: Vollkosten, empfohlener Preis, Preisregeln, Mindestgewinn/-marge |
| `finder` | Product Finder: Opportunity Score 0–100 aus Feeds und eigenen Verkäufen |
| `compliance` | GPSR-Prüfung, Sperre bei fehlenden Pflichtangaben |
| `publisher` | Veröffentlichung nur bei erfüllten Qualitäts-, Rechts-, Sicherheits- und Rentabilitätsregeln |
| `reviews`, `wishlist` | Bewertungen aus verifizierten Bestellungen, Wunschliste |
| `service`, `assistant` | Tickets, Retouren, Reklamationen, FAQ; regelbasierter Assistent (it/de/en) |
| `control` | Control Center: Modi, Not-Aus, Limits, Freigaben, Ereignisprotokoll, Tagesprüfung, Kennzahlen |
| `accounting` | Rechnungen, Gutschriften, FatturaPA-XML, PDF, Journal, Perioden, Ausgaben, Auswertungen, Bollo |
| `tax`, `tax-center` | EU-Umsatzsteuer, OSS, Forfettario, VIES; Steuerkalender, F24-Vorbereitung, INPS-Schätzung |
| `cashflow`, `bank` | Zahlungsstände, Rücklagen, Liquidität; Kontoauszug-Import (CSV, CAMT.053) |
| `marketing` | Google-Merchant-Feed, Warenkorb-Erinnerung (nur mit Einwilligung), Kampagnen, Textvorlagen |
| `notify` | Benachrichtigungen an den Betreiber (E-Mail, Telegram optional) |
| `ops` | Systemstatus, Herzschlag, Fehlerprotokoll, Datensicherung, Installation Center |
| `jobs`, `email` | Warteschlange, Wiederholungen, wiederkehrende Aufgaben; Mailvorlagen, SMTP, Protokoll |
| `shared` | gemeinsame Hilfen |

## Datenfluss: Bestellung → Zahlung → Lieferant → Versand → Buchhaltung

```
Kunde ─► checkout.placeOrder ─► Bestellung pending_payment (Steuer berechnet, Bestand reserviert)
          │                      (Verkaufs-Not-Aus und GPSR-Sperre verhindern den Kauf)
          ▼
   payments.createCheckoutSession ─► Stripe Checkout (Zahlung auf der Stripe-Seite)
          ▼
   Webhook checkout.session.completed (Signatur geprüft, einmalig je Ereignis, Betrag verglichen)
          ▼
   orders.markOrderPaid ─► Jobs: invoice.issue · supplier.create_purchase_orders · email.send · payments.sync_fee
          ▼
   Control-Gate (src/server/control/gate.ts): Not-Aus, Modus, Freigabeschwelle, Tages-/Monats-/Einzellimit,
   Liquidität, Bestand, Einkaufspreis, Deckungsbeitrag ─► erlaubt: supplier.send_purchase_order
                                                       ─► sonst: wartet auf Freigabe in der Verwaltung
          ▼
   Lieferant (E-Mail, manuell oder Adapter) ─► Sendungsnummer (recordShipment / supplier.poll_tracking)
          ▼
   orders.onShipmentRecorded ─► Status shipped, Versandmail
          ▼
   Buchhaltung: Rechnung/Beleg (PDF, FatturaPA-XML), Journalbuchungen, Stripe-Gebühr, OSS/Corrispettivi
   Erstattung: payments.refundOrder ─► Webhook ─► orders.onRefundSucceeded ─► invoice.credit_note
```

Unbezahlte Bestellungen storniert `orders.cancel_unpaid` nach Ablauf der Frist und gibt den Bestand frei.
Ist der Bestand „unbekannt“ (kein Feed), übermittelt auch der Autopilot nichts automatisch.

## Jobs und Automatisierung

Ausführung: Dienst `worker` (`scripts/worker.ts`, alle 5 s fällige Jobs, jede Minute Einplanung) oder – mit der
eingebetteten Datenbank – der Endpunkt `/api/cron` im Shop-Prozess, angestoßen von
`deploy/windows/cron-schleife.ps1`. Fehlgeschlagene Jobs werden mit wachsendem Abstand wiederholt, danach
`dead` und landen im Fehlerprotokoll.

| Gruppe | Jobtypen |
|---|---|
| Kern | `invoice.issue`, `invoice.credit_note`, `supplier.create_purchase_orders`, `supplier.send_purchase_order`, `supplier.sync_feed`, `supplier.poll_tracking`, `payments.sync_fee`, `orders.cancel_unpaid`, `email.send`, `maintenance.cleanup` |
| NEXORA | `pricing.reprice`, `finder.rescore`, `compliance.recheck`, `stripe.sync_balance`, `stripe.sync_payouts`, `stripe.sync_disputes`, `marketing.abandoned_cart`, `notify.telegram`, `backup.run`, `control.daily_check` |

Wiederkehrende Aufgaben (registriert über `registerRecurringTask`): `pricing.nightly`, `compliance.nightly`,
`publisher.autopilot`, `marketing.abandoned_cart`, `stripe.account_sync`, `control.daily`, `ops.heartbeat`,
`ops.daily_backup` (ab 03:00 Uhr Rom), `service.autoclose_resolved`. Module werden über
`src/server/jobs/extensions.ts` geladen; fehlt ein Handler, wird der Job `dead` mit `job_handler_missing`.

## Control Center

Verwaltung `/admin/control`, Einstellungen `/admin/settings/control`, Logik `src/server/control`.

| Element | Inhalt |
|---|---|
| Modi | `manual` (Standard) · `semi` · `autopilot` (in der Oberfläche MANUAL / SEMI-AUTOMATIC / AUTOPILOT) |
| Not-Aus | `killSwitches.purchaseOrders`, `killSwitches.sales`, `killSwitches.adSpend` |
| Limits | Tages- und Monatsausgaben, Höchstbetrag je Lieferantenbestellung (0 = nichts automatisch) |
| Freigaben | neue Produkte, Lieferantenbestellungen über einer Schwelle |
| Protokoll | Tabelle `control_events`; Änderungen aus den Einstellungen werden mitgeschrieben |

## Rollen und Rechte

Matrix in `src/lib/permissions.ts`, Serverprüfung `requirePermission()` aus `@/server/auth` (jede Seite und
Aktion prüft selbst).

| Rolle | Rechte |
|---|---|
| `owner` (Eigentümer) | alles, auch Eigentümer verwalten |
| `admin` | alles außer `owners.manage` |
| `staff` / `support` (Kundenservice) | Bestellungen und Kunden lesen, Kundenservice lesen/schreiben |
| `accounting` (Buchhaltung) | Bestellungen lesen, Finanzen, Belege, Ausgaben, Auswertungen, Steuern vorbereiten, Stripe lesen |
| `commercialista` | nur lesend: Finanzen, Steuern, Belege, plus Export |
| `customer` | keine Verwaltungsrechte |

Alle Verwaltungsseiten und Server Actions prüfen feine Rechte (`requirePermission`); die Navigation zeigt nur, was
die Rolle öffnen darf (`src/components/admin/shell/nav-items.test.ts`). Kundenservice darf Bestellungen pflegen,
Erstattungen bleiben bei Eigentümer und Administrator.

## Architekturentscheidungen

**Eigene Commerce-Schicht, kein Medusa (02.12.2026).** Der vorhandene Kern (Katalog, Kasse, Stripe mit
Webhooks und Idempotenz, Lieferantenbestellungen, italienische Buchhaltung mit FatturaPA/OSS/Corrispettivi,
Job-Warteschlange, Sicherheit) war geprüft. Medusa bringt keine italienische Steuerlogik mit; sie müsste
nachgebaut und an Medusas Datenmodell angepasst werden. Medusa wäre zudem ein zweiter Server mit eigenen
Schemata und eigener Verwaltung – mehr Betriebsaufwand ohne fachlichen Gewinn.

**Rust geprüft, nicht eingesetzt.** Die Last liegt in Datenbank und Netzwerk, es gibt keinen rechenintensiven
Pfad. Ein zweiter Sprach-Stack brächte Aufwand ohne messbaren Vorteil.

**PGlite neben PostgreSQL.** Gleiche SQL-Semantik ohne Datenbankserver für Entwicklung und Tests; Produktivbetrieb
mit PostgreSQL. PGlite verträgt nur einen Prozess (siehe [OPERATIONS.md](OPERATIONS.md)).
