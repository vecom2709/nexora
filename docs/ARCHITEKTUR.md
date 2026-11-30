# Architektur

EU-weiter Dropshipping-Shop mit Sitz in Italien: Storefront, Verwaltung, Stripe-Zahlung,
Lieferantenanbindung, italienische Buchhaltung, Automatisierung.

## Stack

| Bereich | Technologie | Begründung |
|---|---|---|
| Anwendung | Next.js 16 (App Router), React 19, TypeScript strict | Ein Deployment für Shop, Verwaltung und API |
| Datenbank | PostgreSQL über Drizzle ORM | Transaktionen, Fremdschlüssel, fortlaufende Nummernkreise |
| Lokal / Tests | PGlite (eingebettetes PostgreSQL) | Läuft ohne Docker und ohne Datenbankserver, gleiche SQL-Semantik |
| Zahlung | Stripe Checkout + Webhooks | Kartendaten berühren den Server nie (PCI SAQ A) |
| Oberfläche | Tailwind CSS 4, eigene Komponenten | Kein UI-Framework als Abhängigkeit |
| Sprachen | next-intl: it, de, en, fr, es | EU-weiter Verkauf |
| Tests | Vitest gegen In-Memory-PGlite | Echte Datenbank statt Mocks |

Rust wurde geprüft und nicht eingesetzt: Die Last liegt in Datenbank und Netzwerk, nicht in CPU-Arbeit;
ein zweiter Sprach-Stack hätte nur Aufwand ohne messbaren Vorteil gebracht.

## Grundregeln

- Geld: Integer-Cent. Steuersätze: Basispunkte. Hilfsfunktionen in `src/lib/money.ts`.
- Schema (`src/db/schema.ts`) und Modulverträge (`src/server/contracts.ts`) werden nur zentral geändert.
- Module unter `src/server/<modul>/index.ts` sprechen nur über die Vertragsfunktionen miteinander.
- Alles, was nach einer Zahlung passiert, läuft über die Job-Warteschlange (Tabelle `jobs`) und ist idempotent.
- Stripe-LIVE-Schlüssel werden nur akzeptiert, wenn `STRIPE_LIVE_MODE_CONFIRMED=true` gesetzt ist.
- Tokens (Session, Warenkorb, Bestellzugriff) stehen nur gehasht in der Datenbank.

## Module

| Modul | Verantwortung |
|---|---|
| `settings` | Stammdaten, Steuerregime, Nummernkreise |
| `tax` | Umsatzsteuer EU-weit, OSS, Forfettario, VIES-Prüfung |
| `catalog` | Produkte, Varianten, Kategorien, Übersetzungen, Bestand |
| `checkout` | Warenkorb, Versandarten, Rabattcodes, Bestellanlage |
| `orders` | Statusmaschine, Nummernkreis, Kundenansicht |
| `payments` | Stripe Checkout, Webhooks, Erstattungen, Gebühren |
| `accounting` | Rechnungen, Gutschriften, FatturaPA-XML, PDF, Journal, Auswertungen |
| `suppliers` | Lieferanten, Feed-Import, Lieferantenbestellungen, Sendungen |
| `jobs` | Warteschlange, Wiederholungen, wiederkehrende Aufgaben |
| `email` | Vorlagen in fünf Sprachen, SMTP-Versand, Protokoll |
| `auth` | Anmeldung, Sitzungen, Rollen, 2FA, Audit-Log, Rate-Limit, Verschlüsselung |

## Ablauf einer Bestellung

1. `checkout.placeOrder` berechnet Steuer (`tax`), reserviert Bestand (`catalog`), legt die Bestellung `pending_payment` an.
2. `payments.createCheckoutSession` leitet zu Stripe Checkout.
3. Webhook `checkout.session.completed` → `orders.markOrderPaid` → Jobs:
   `invoice.issue`, `supplier.create_purchase_orders`, `email.send`, `payments.sync_fee`.
4. `suppliers.sendPurchaseOrder` übermittelt an den Lieferanten; `recordShipment` erfasst die Sendung.
5. `orders.onShipmentRecorded` setzt `shipped` und verschickt die Versandmail.
6. Erstattung: `payments.refundOrder` → Webhook → `orders.onRefundSucceeded` → Gutschrift.
7. Unbezahlte Bestellungen werden nach Ablauf storniert, der Bestand freigegeben.
