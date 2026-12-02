# Abnahmeprotokoll NEXORA 1.0 (Vorlage)

Stand der Einträge: **02.12.2026**, nach [BUILD_STATUS.md](BUILD_STATUS.md) (Phasen N1–N6 abgeschlossen, N7 =
diese Dokumente). Die Spalten „Abnahme“ füllt der Betreiber bei der Abnahme aus.

## Statusbegriffe

| Begriff | Bedeutung |
|---|---|
| **technisch getestet** | Code vorhanden, automatisierte Tests grün, im lokalen Shop ausprobiert |
| **produktionsbereit** | zusätzlich Betrieb, Sicherheit und Doku geprüft; braucht nur noch Zugangsdaten |
| **tatsächlich verbunden** | mit echtem Konto des Betreibers verbunden und erfolgreich aufgerufen |
| **noch nicht freigeschaltet** | bewusst gesperrt bis zur Freigabe des Eigentümers |

Werte: **ja** · **teilweise** · **nein** · **–** (trifft nicht zu, kein externer Dienst).

## Gesamtnachweis (nach N6, 02.12.2026)

| Prüfung | Befehl | Ergebnis laut BUILD_STATUS |
|---|---|---|
| Typprüfung | `npm run typecheck` | 0 Fehler |
| Lint | `npm run lint` | 0 Fehler |
| Tests | `npm test` | 1628/1628 grün |
| Produktivbau | `npm run build` | erfolgreich, ohne Warnungen |
| Schema | `npm run db:generate` | keine Änderungen |
| Browser | manueller Durchgang | Shop 19 Seiten (it/de/en/fr/es), Verwaltung 48 Seiten, DE/IT, Chat |
| Prüfwelle N6 | 5 unabhängige Prüfer + Gegenprüfung je Befund | 36 Befunde, 35 bestätigt und mit Regressionstest behoben, 1 verworfen |

**Warum nirgends „produktionsbereit: ja“ steht:** Die Prüfwelle N6 ist abgeschlossen, aber Docker, Caddy, nginx, systemd sowie der Betrieb gegen einen echten PostgreSQL-Server wurden nie ausgeführt
([docs/INSTALLATION.md](docs/INSTALLATION.md#was-geprüft-ist)).

**Nicht tatsächlich verbunden:** Stripe (auch nicht im Testmodus – der Testschlüssel fehlt), Lieferanten-
Schnittstellen, SMTP, Telegram, WhatsApp, Google Merchant Center, Social-Media-Plattformen, Bank/Open Banking,
SdI. Getestet wurde gegen nachgebildete Dienste und die eingebettete Datenbank.

## Bereiche 01–24

| Nr. | Bereich | technisch getestet | produktionsbereit | tatsächlich verbunden | noch nicht freigeschaltet | Nachweis | Abnahme (Datum, Kürzel) |
|---|---|---|---|---|---|---|---|
| 01 | Installation, Docker, Migrationen, Backups, Admin, HTTPS-Vorlagen | teilweise – Migrationen, Setup, Admin-Anlage, PGlite-Sicherung/-Wiederherstellung, Startprüfungen; `install.ps1` und `install.sh` ohne belegten Lauf; Docker/Caddy/systemd nie gestartet | nein | – | – | `scripts/startup-checks.test.ts`, `src/db/migration-0004.test.ts`, `src/lib/env-ops.test.ts`, `src/server/ops/ops.test.ts`; Prüfliste in docs/INSTALLATION.md | |
| 02 | Design (Palette, Logo, einheitlich) | ja | nein (Betrieb auf echtem Server ungeprüft) | – | – | `src/components/brand/brand.test.ts`, `src/components/brand/palette.test.ts`, `src/lib/ui/tokens.test.ts`; Browser-Durchgang | |
| 03 | Shop (Filter, Wunschliste, Vergleich, Bestseller, Bewertungen, 13 Kategorien) | ja | nein | – | – | `src/server/catalog/shop-features.test.ts`, `src/components/shop/catalog/listing-filters.test.ts`, `src/server/wishlist/wishlist.test.ts`, `src/server/reviews/reviews.test.ts`, `src/components/shop/product/compare-list.test.ts`, `src/server/catalog/seed-categories.test.ts` | |
| 04 | Product Finder (Opportunity Score) | ja | nein | nein – keine Marktdaten-Quelle; Werte „unbekannt“ | – | `src/server/finder/finder.test.ts`, `src/server/suppliers/feed/finder-candidates.test.ts` | |
| 05 | Lieferanten (Feed, E-Mail/manuell, Adapter, Recherche) | ja (Feed, E-Mail, manuell) | nein | **nein** – kein Lieferantenkonto, keine API | ja – Adapter nur für dokumentierte Schnittstellen nach Vertrag | `src/server/suppliers/suppliers.test.ts`, `src/server/suppliers/purchase-orders.test.ts`, `src/server/suppliers/net/safe-fetch.test.ts`; [docs/LIEFERANTEN.md](docs/LIEFERANTEN.md) | |
| 06 | Profit Engine | ja | nein | – | – | `src/server/pricing/calc.test.ts`, `src/server/pricing/engine.test.ts`, `src/server/pricing/control-gate.test.ts` | |
| 07 | Product Publisher | ja | nein | – | – | `src/server/publisher/publisher.test.ts` | |
| 08 | Stripe (Checkout, Webhooks, Erstattungen, Guthaben, Auszahlungen, Disputes) | ja – gegen nachgebildetes Stripe | nein | **nein** – auch kein Testmodus (Testschlüssel fehlt) | ja – LIVE nur mit `STRIPE_LIVE_MODE_CONFIRMED=true` durch den Betreiber | `src/server/payments/payments.test.ts`, `src/server/payments/line-items.test.ts`, `src/server/stripe-account/stripe-account.test.ts`; [docs/STRIPE.md](docs/STRIPE.md) Abschnitt 2 offen | |
| 09 | Bestellautomatik (Prüfung vor Lieferantenbestellung) | ja | nein | nein (hängt an 05, 08) | ja – Grundzustand manuell, Limits 0 | `tests/integration/order-lifecycle.test.ts`, `tests/integration/order-edge-cases.test.ts`, `src/server/control/control.test.ts` | |
| 10 | Kundenportal (Retouren, Reklamationen, Tickets, Wunschliste, Sprache) | ja | nein | – | – | `src/server/service/service.test.ts`, `src/components/shop/account/order-totals.test.ts`, `src/components/shop/account/next-path.test.ts`, `src/app/[locale]/order/return-link.test.ts` | |
| 11 | Verwaltung (de/it, Rollen, alle Bereiche) | ja | nein (Betrieb auf echtem Server ungeprüft) – alle Seiten mit feinen Rechten | – | – | `src/i18n/admin.test.ts`, `src/server/auth/permissions.test.ts`, `src/components/admin/shell/nav-items.test.ts` | |
| 12 | Finanzen (Ansichten, PDF/CSV/Excel, Historie, gesperrte Perioden) | ja | nein | – | – | `src/server/accounting/journal.test.ts`, `src/server/accounting/reports.test.ts`, `src/components/admin/finance/xlsx.test.ts`, `src/components/admin/finance/ledger-csv.test.ts` | |
| 13 | Italienische Steuern (FatturaPA, OSS, Kalender, F24, INPS) | ja | nein – Werte vom Commercialista zu bestätigen, XML nicht gegen amtliches Schema geprüft | **nein** – keine SdI-Übermittlung | ja – SdI und F24 nur Vorbereitung | `src/server/tax/tax.test.ts`, `src/server/tax-center/tax-center.test.ts`, `src/server/tax-center/calendar.test.ts`, `src/server/accounting/documents.test.ts`, `src/components/admin/finance/fatturapa-export.test.ts` | |
| 14 | Cashflow und Bank (Rücklagen, Liquiditätssperre, CSV/CAMT.053) | ja | nein | nein – nur Import von Kontoauszügen, kein Open Banking | – | `src/server/cashflow/cashflow.test.ts`, `src/server/bank/bank.test.ts`, `src/server/bank/parse.test.ts` | |
| 15 | Marketing (Merchant-Feed, Warenkorb-Erinnerung, Kampagnen) | ja | nein | **nein** – Google Merchant Center und Social Media nicht verbunden | ja – Veröffentlichung auf Plattformen; Warenkorb-Erinnerung standardmäßig aus | `src/server/marketing/marketing.test.ts`, `src/server/marketing/feed.test.ts`, `src/app/feeds/google/[feed]/route.test.ts`, `src/server/auth/marketing-consent.test.ts` | |
| 16 | Kundenservice (Assistent, Tickets, Telegram, WhatsApp) | ja (Assistent, Tickets, Telegram-Logik) | nein | **nein** – Telegram ohne Token, WhatsApp nur vorbereitet | ja – Telegram, WhatsApp | `src/server/assistant/assistant.test.ts`, `src/app/api/assistant/route.test.ts`, `src/server/notify/notify.test.ts`, `src/server/service/service.test.ts` | |
| 17 | Compliance (GPSR, automatische Sperre, Rechtstexte) | ja | nein – Rechtstexte nicht anwaltlich geprüft | – | – | `src/server/compliance/compliance.test.ts`, `src/server/settings/initial-compliance.test.ts`, `src/components/shop/legal/documents.test.ts`, `src/components/shop/legal/completeness.test.ts`; [docs/RECHTSTEXTE.md](docs/RECHTSTEXTE.md) | |
| 18 | Control Center (Modi, Not-Aus, Limits, Protokoll) | ja | nein | – | ja – Grundzustand `manual`, Limits 0 | `src/server/control/control.test.ts`, `src/server/control/settings-change.test.ts`, `src/server/checkout/sales-pause.test.ts` | |
| 19 | Dashboard (Kennzahlen, Liquidität, Prognosen, Empfehlungen) | ja | nein | – | – | `src/server/control/metrics.test.ts`, `src/components/admin/dashboard/home.test.tsx`, `src/components/admin/dashboard/dashboard-parts.test.tsx` | |
| 20 | Sicherheit (2FA, Rechte, CSP, CSRF, Rate-Limits, `npm audit`) | ja – ohne Penetrationstest; CI-Job `npm audit` nie gelaufen | nein – N6-Prüfwelle ohne offenen Befund; kein Penetrationstest, Betrieb auf echtem Server ungeprüft | – | – | `src/server/auth/auth.test.ts`, `src/server/auth/primitives.test.ts`, `src/server/auth/permissions.test.ts`, `src/proxy.test.ts`, `src/app/api/cron/route.test.ts`; `.github/workflows/ci.yml` | |
| 21 | Abnahme (Protokoll, Stripe-Testmodus) | teilweise – Tests und Browser-Durchgang; Stripe-Testmodus nicht durchgeführt | nein | nein | – | dieses Dokument; `npm test`, `npm run typecheck`, `npm run lint` | |
| 22 | Kosten | – (Dokument) | – | – | – | [COSTS.md](COSTS.md), [docs/KOSTEN-QUELLEN.md](docs/KOSTEN-QUELLEN.md) | |
| 23 | Installation Center (geführte Ersteinrichtung) | ja | nein | – | – | `src/components/admin/setup/messages.test.ts`, `src/components/admin/setup/settings-schemas.test.ts`, `src/server/ops/status-contract.test.ts`; `/admin/setup` | |
| 24 | Pflichtdateien | – (Dokumente) | – | – | – | README.md, INSTALL.md, ARCHITECTURE.md, SECURITY.md, OPERATIONS.md, COSTS.md, BUILD_STATUS.md, GO_LIVE_CHECKLIST.md, ACCEPTANCE.md, .env.example, docker-compose.yml | |

## Offene Punkte zur Abnahme

1. Docker-Prüfliste (18 Punkte) auf einem echten Server abarbeiten; `install.sh` dort ausführen.
2. Stripe-Testmodus mit echtem Testschlüssel nach [docs/STRIPE.md](docs/STRIPE.md), Abschnitt 2.
3. SMTP, Telegram und – nach Vertrag – Lieferanten-Schnittstellen verbinden und je einen erfolgreichen Aufruf
   belegen; erst dann „tatsächlich verbunden: ja“.
4. Rechtstexte (Anwalt) und Steuerwerte (Commercialista) prüfen lassen.
5. Streichpreise erscheinen erst, wenn 30 Tage Preis-Historie vorliegen (EU-Omnibus-Regel, seit 02.12.2026 erfasst).

## Unterschriften

| Rolle | Name | Datum | Ergebnis (abgenommen / mit Auflagen / nicht abgenommen) |
|---|---|---|---|
| Betreiber | | | |
| Technisch | | | |
