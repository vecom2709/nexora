# NEXORA – Smart Shopping

Online-Shop für Dropshipping mit Sitz in Italien und Verkauf in der ganzen EU. Ein Programm umfasst den Shop
(it, de, en, fr, es), das Kundenkonto, die Verwaltung (Deutsch und Italienisch), die Zahlung über Stripe
Checkout, die Anbindung von Lieferanten per Feed, die italienische Buchhaltung (Rechnungen, FatturaPA-XML,
OSS, Corrispettivi) und eine Job-Warteschlange für alles, was nach einer Zahlung passiert.

Technik: Next.js 16 (App Router), React 19, TypeScript strict, Drizzle ORM auf PostgreSQL (lokal eingebettet
über PGlite), Tailwind CSS 4, next-intl, Vitest. Aufbau: [ARCHITECTURE.md](ARCHITECTURE.md).

> **Stand 02.12.2026: in Entwicklung, nicht live.**
> - Geprüft (nach Prüfwelle N6, 02.12.2026): `tsc` 0 Fehler, ESLint 0, 1628/1628 Tests, `next build` ohne Warnungen,
>   Durchgang im Browser (Shop und Verwaltung, DE/IT). 35 bestätigte Prüfbefunde behoben.
> - **Nicht tatsächlich verbunden:** Stripe (auch der Testmodus nicht, der Testschlüssel fehlt), Lieferanten-
>   Schnittstellen, SMTP, Telegram, WhatsApp, Google Merchant Center, Bank. Ohne Zugangsdaten bleiben diese
>   Bereiche „nicht verbunden“; es wird nichts vorgetäuscht.
> - LIVE-Zahlungen, SdI-Übermittlung und F24 sind gesperrt, bis der Betreiber sie freigibt.
> - Docker, Caddy, nginx und systemd sind Vorlagen und wurden noch nie gestartet.
>
> Einzelheiten je Bereich: [ACCEPTANCE.md](ACCEPTANCE.md) und [BUILD_STATUS.md](BUILD_STATUS.md).

## Funktionsumfang

Legende: ✅ Code vorhanden und automatisiert getestet · 🔒 braucht ein Konto oder die Freigabe des Betreibers

| Bereich | Inhalt | Stand |
|---|---|---|
| Shop | Katalog, Suche, Filter, Varianten, Warenkorb, Gastkauf, Registrierung, Rabatte, Wunschliste, Vergleich, Bewertungen nur aus verifizierten Bestellungen, 13 Grundkategorien, SEO | ✅ |
| Kundenkonto | Bestellungen, Belege, Adressen, Retouren, Reklamationen, Support-Tickets, Datenschutz, Sprache | ✅ |
| Zahlung | Stripe Checkout, Webhooks, Erstattungen, Gebühren, Guthaben/Auszahlungen/Disputes, Live-Riegel | ✅ Code · 🔒 Konto |
| Lieferanten | CSV/XML-Feed, Übermittlung per E-Mail oder manuell, Adapter-Schnittstelle | ✅ Feed · 🔒 APIs |
| Product Finder, Profit Engine, Publisher | Opportunity Score 0–100 (fehlende Marktdaten = „unbekannt“), Vollkostenrechnung, Preisregeln, Veröffentlichung nur nach Prüfregeln | ✅ |
| Bestellautomatik | Zahlung → Prüfung (Bestand, Einkaufspreis, Deckungsbeitrag, Liquidität, Limits) → Lieferantenbestellung → Sendung | ✅ |
| Control Center | Modi MANUAL / SEMI-AUTOMATIC / AUTOPILOT, Not-Aus, Ausgabenlimits, Ereignisprotokoll | ✅ |
| Buchhaltung und Steuern | Journal (revisionssicher), GuV, Perioden, Exporte CSV/Excel/PDF, FatturaPA-XML, OSS, Corrispettivi, Steuerkalender, F24-Vorbereitung | ✅ Code · 🔒 SdI/F24 |
| Cashflow und Bank | Zahlungsstände, Rücklagen, Liquiditätssperre, Kontoauszug-Import (CSV, CAMT.053) | ✅ |
| Marketing | Google-Merchant-Feed, Warenkorb-Erinnerung nur mit Einwilligung, Kampagnen, Textvorlagen | ✅ Code · 🔒 Plattformen |
| Kundenservice | Regelbasierter Assistent (it/de/en), Tickets, Telegram-Meldung | ✅ Code · 🔒 Telegram |
| Compliance | GPSR-Felder, automatische Sperre bei fehlenden Pflichtangaben, Rechtstext-Vorlagen | ✅ Code · Rechtstexte ungeprüft |
| Betrieb | Installation Center, Systemstatus, Fehlerprotokoll, Datensicherung aus der Verwaltung | ✅ |
| Sicherheit | 2FA, scrypt, Rollenrechte, Rate-Limits, CSP, CSRF-Schutz, Verschlüsselung, Audit-Log | ✅ · kein externer Penetrationstest |

## Schnellstart

**Windows, lokal (Entwicklung und Testmodus, eingebettete Datenbank):**

```
powershell -ExecutionPolicy Bypass -File .\install.ps1
npm run dev
```

In einem zweiten Fenster die Automatisierung:

```
powershell -ExecutionPolicy Bypass -File deploy\windows\cron-schleife.ps1
```

Wichtig: Mit der eingebetteten Datenbank darf nur **ein** Programm auf die Daten zugreifen. Deshalb hier die
Cron-Schleife statt `npm run worker` (das Skript `install.ps1` nennt am Ende `npm run worker` – das gilt nur
mit PostgreSQL, siehe [INSTALL.md](INSTALL.md)).

**Linux-Server mit Docker (Produktivbetrieb, ungeprüft bis zum ersten Lauf):**

```
bash install.sh --domain shop.example.com --email betreiber@example.com
```

Shop unter `http://localhost:3000` bzw. `https://<Domain>`, Verwaltung unter `/admin`, Ersteinrichtung im
Installation Center unter `/admin/setup`. Vollständige Anleitung: [INSTALL.md](INSTALL.md).

## Befehle

| Befehl | Zweck |
|---|---|
| `npm run dev` | Entwicklungsserver |
| `npm run build` / `npm start` | Produktivbau / Start |
| `npm run typecheck` · `npm run lint` · `npm test` | Typprüfung · Lint · Tests (gegen eingebettete Datenbank im Arbeitsspeicher) |
| `npm run setup` | Migrationen und Grunddaten (liest `.env`) |
| `npm run db:migrate` | nur Migrationen (liest `.env` **nicht**) |
| `npm run db:generate` | Migration aus dem Schema erzeugen (Entwicklung) |
| `npm run admin:create` | Eigentümer anlegen bzw. zurücksetzen (`-- --reset-2fa`, `-- --admin`) |
| `npm run worker` | Automatisierung als Dauerprozess – **nur mit PostgreSQL** |
| `node scripts/healthcheck.mjs [Adresse]` | prüft `/api/health` |
| `scripts/backup.sh` · `scripts/restore.sh` | Datensicherung · Wiederherstellung |

## Dokumente

| Dokument | Inhalt |
|---|---|
| [INSTALL.md](INSTALL.md) | Installation Windows/Linux, Docker, ohne Docker, Ersteinrichtung, Stripe-Testmodus, HTTPS |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Module, Datenfluss, Jobs, Control Center, Rollen, Architekturentscheidungen |
| [SECURITY.md](SECURITY.md) | Sicherheitsmaßnahmen, Geheimnisse, Live-Riegel, Meldung von Lücken |
| [OPERATIONS.md](OPERATIONS.md) | Betrieb rund um die Uhr, Worker/Cron, Sicherung, Fehlerprotokoll, Updates, Not-Aus |
| [COSTS.md](COSTS.md) | Kosten mit Quellen (Stand 02.12.2026) |
| [GO_LIVE_CHECKLIST.md](GO_LIVE_CHECKLIST.md) | Checkliste bis zum ersten echten Verkauf, mit Verantwortlichen |
| [ACCEPTANCE.md](ACCEPTANCE.md) | Abnahmeprotokoll NEXORA 1.0, Bereiche 01–24 |
| [BUILD_STATUS.md](BUILD_STATUS.md) | Lebendes Statusdokument der Entwicklung |
| `docs/` | Ausführliche Fachdokumente: [INSTALLATION](docs/INSTALLATION.md), [BETRIEB](docs/BETRIEB.md), [SICHERHEIT](docs/SICHERHEIT.md), [STRIPE](docs/STRIPE.md), [RECHTSTEXTE](docs/RECHTSTEXTE.md), [LIEFERANTEN](docs/LIEFERANTEN.md), [KOSTEN-QUELLEN](docs/KOSTEN-QUELLEN.md), [MODUL-API](docs/MODUL-API.md), [ARCHITEKTUR](docs/ARCHITEKTUR.md), [DESIGN](docs/DESIGN.md), [FORTSCHRITT](docs/FORTSCHRITT.md) |

## Verzeichnisse

| Pfad | Inhalt |
|---|---|
| `src/app` | Seiten, Layouts, Route Handler (Shop unter `[locale]`, Verwaltung unter `admin`, API unter `api`) |
| `src/server` | Fachmodule (siehe [ARCHITECTURE.md](ARCHITECTURE.md)) |
| `src/db`, `drizzle` | Schema, Datenbankzugriff, Migrationen `0000`–`0004` |
| `src/components`, `messages` | Oberfläche, Übersetzungen (Shop 5 Sprachen, Verwaltung de/it) |
| `scripts` | Migration, Setup, Worker, Admin-Anlage, Sicherung, Wiederherstellung, Healthcheck |
| `deploy` | Caddyfile, nginx-Vorlage, systemd-Units, Windows-Cron-Schleife, Bündelskript für das Docker-Image |
