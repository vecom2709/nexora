# Go-Live-Checkliste – NEXORA

Erst wenn **alle** Punkte abgehakt sind, wird auf LIVE-Zahlungen umgeschaltet. Jeder Punkt hat einen
Verantwortlichen:

- **Betreiber** – Eigentümer des Shops (Konten, Verträge, Freigaben)
- **Commercialista** – Steuerberater (Steuerregime, Belege, Fristen)
- **Technisch** – wer den Server betreibt (Installation, Sicherheit, Prüfungen)

Bei Rechtstexten zusätzlich ein **Anwalt** (Verbraucher- und Datenschutzrecht), siehe
[docs/RECHTSTEXTE.md](docs/RECHTSTEXTE.md).

## A. Unternehmen und Steuern

| ✔ | Punkt | Verantwortlich |
|---|---|---|
| [ ] | Gewerbe angemeldet (ComUnica/SCIA beim SUAP), Partita IVA, ATECO-2025-Code passend zum Sortiment | Betreiber, Commercialista |
| [ ] | Steuerregime festgelegt (Forfettario/Ordinario), in `/admin/settings/tax` eingetragen | Commercialista, Betreiber |
| [ ] | **OSS:** Registrierung ja/nein entschieden; Zusammenspiel forfettario und OSS geklärt, bevor DE/FR/ES als Lieferländer freigegeben werden | Commercialista |
| [ ] | **SdI-Kanal** festgelegt: Upload der FatturaPA-XML über das kostenlose Portal „Fatture e Corrispettivi“ oder über die Software des Commercialista (der Shop übermittelt nicht selbst); Rhythmus des Exports festgelegt | Commercialista, Betreiber |
| [ ] | Beispielrechnung und FatturaPA-XML vom Commercialista geprüft (XML wurde nicht gegen das amtliche Schema validiert) | Commercialista |
| [ ] | Codici tributo, Fristen und INPS-Werte im Steuerkalender (`/admin/taxes/deadlines`) bestätigt; F24 bleibt Vorbereitung | Commercialista |
| [ ] | PEC-Postfach, SPID/CIE für das Portal der Agenzia delle Entrate vorhanden | Betreiber |
| [ ] | Firmendaten vollständig (`/admin/settings/company`): Name, Anschrift, Partita IVA, Codice Fiscale, PEC, REA, IBAN, Support-E-Mail | Betreiber |
| [ ] | CONAI-, LUCID- und RAEE-Pflichten für das Sortiment geklärt | Commercialista, Betreiber |

## B. Recht und Produkte

| ✔ | Punkt | Verantwortlich |
|---|---|---|
| [ ] | **Rechtstexte prüfen lassen** (Impressum, AGB, Widerruf, Datenschutz, Versand und Zahlung) in allen fünf Sprachen; die 16 Annahmen aus [docs/RECHTSTEXTE.md](docs/RECHTSTEXTE.md) bestätigt oder angepasst | Anwalt, Betreiber |
| [ ] | Steuerhinweise in den Rechtstexten bestätigt | Commercialista |
| [ ] | **GPSR:** jedes aktive Produkt mit Hersteller, EU-Verantwortlichem (falls Hersteller außerhalb der EU), Produktkennung mit Bild, Warn- und Sicherheitshinweisen; keine Produkte mit Status „gesperrt“ freigeschaltet | Betreiber |
| [ ] | Bildrechte der Produktbilder geklärt (`products.image_rights`) | Betreiber |
| [ ] | Auftragsverarbeitungsverträge (Hosting, Stripe, Mailanbieter, Lieferanten), Verzeichnis der Verarbeitungstätigkeiten | Betreiber |
| [ ] | Lieferantenvertrag geschlossen, Rücksendeanschrift und Lieferzeiten bekannt, Lagerstandort (EU oder Drittland, IOSS) geklärt | Betreiber |

## C. Server, Domain, HTTPS

| ✔ | Punkt | Verantwortlich |
|---|---|---|
| [ ] | Server gemietet (Vorschläge in [COSTS.md](COSTS.md)); Firewall nur 80/443/SSH, SSH nur mit Schlüssel | Betreiber, technisch |
| [ ] | **Domain** registriert, A/AAAA-Eintrag auf den Server | Betreiber, technisch |
| [ ] | Installation mit `install.sh` bzw. Docker Compose; **Prüfliste für den ersten Lauf** (18 Punkte, [docs/INSTALLATION.md](docs/INSTALLATION.md)) vollständig abgehakt | technisch |
| [ ] | **HTTPS** mit gültigem Zertifikat, `http://` leitet um, `APP_URL` stimmt exakt, `TRUST_PROXY=true` hinter Caddy | technisch |
| [ ] | `/api/cron` von außen 404, Port 5432 und 3000 von außen nicht erreichbar | technisch |
| [ ] | Externe Überwachung auf `/api/health` eingerichtet | technisch |
| [ ] | SMTP eingerichtet, SPF/DKIM/DMARC gesetzt, Testmail (`/admin/settings/email`) kommt an und landet nicht im Spam | technisch, Betreiber |

## D. Sicherheit und Zugänge

| ✔ | Punkt | Verantwortlich |
|---|---|---|
| [ ] | **2FA** für jedes Verwaltungskonto aktiv (`/admin/settings/account`) | Betreiber, alle Konten |
| [ ] | Eigene Konten mit passender Rolle (Kundenservice, Buchhaltung, Commercialista) statt geteilter Zugänge (`/admin/users`) | Betreiber |
| [ ] | `.env` mit Rechten 600, getrennt und verschlüsselt gesichert; `APP_SECRET` sicher verwahrt | technisch |
| [ ] | 2FA im Stripe-Konto, eingeschränkte Teamrollen, Benachrichtigung bei Disputes | Betreiber |
| [ ] | Prüfwelle N6 (Sicherheit, Steuer, Ablauf, UI) abgeschlossen; feine Rechte auch für Bestellungen, Versand, Rabatte, Lieferanten | technisch |

## E. Backups

| ✔ | Punkt | Verantwortlich |
|---|---|---|
| [ ] | Tägliche Sicherung läuft (Job `backup.run` und/oder `scripts/backup.sh docker` per cron/Timer) | technisch |
| [ ] | Verschlüsselte Kopie außer Haus | technisch, Betreiber |
| [ ] | **Wiederherstellung einmal geübt** auf einem zweiten Rechner ([OPERATIONS.md](OPERATIONS.md)) | technisch |

## F. Stripe: Verifizierung, Testmodus-Abnahme, LIVE-Freigabe

| ✔ | Punkt | Verantwortlich |
|---|---|---|
| [ ] | **Stripe-Konto vollständig verifiziert** (Unternehmens- und Bankdaten), Auszahlungskonto hinterlegt, Abrechnungstext gesetzt | Betreiber |
| [ ] | Testschlüssel `sk_test_…` und Test-Webhook eingetragen (`STRIPE_LIVE_MODE_CONFIRMED=false`) | technisch |
| [ ] | **Testmodus-Abnahme** auf dem späteren Produktivserver: alle 10 Schritte aus [docs/STRIPE.md](docs/STRIPE.md), Abschnitt 2 (Zahlung, 3D Secure, Ablehnung, Abbruch, Ablauf, anderes EU-Land, Voll- und Teilerstattung, Versand, Webhooks 200) | technisch, Betreiber |
| [ ] | Rechnungen und Gutschriften aus dem Testlauf vom Commercialista angesehen | Commercialista |
| [ ] | Testdaten bereinigt bzw. Produktivbetrieb mit frischer Datenbank (Testrechnungen verbrauchen Nummern) | technisch, Commercialista |
| [ ] | Control Center bewusst eingestellt: Modus, Limits, Freigabeschwellen, Rücklagen (`/admin/settings/control`, `/admin/settings/reserves`) | Betreiber |
| [ ] | **LIVE-Freigabe durch den Betreiber:** Live-Schlüssel, eigener Live-Webhook, `STRIPE_LIVE_MODE_CONFIRMED=true`, Neustart ([docs/STRIPE.md](docs/STRIPE.md), Abschnitt 4) | **nur Betreiber** |
| [ ] | Erste echte Bestellung mit kleinem Betrag und eigener Karte, anschließend erstattet; Live-Webhook antwortet 200 | Betreiber, technisch |

## Freigabe

| Rolle | Name | Datum | Unterschrift |
|---|---|---|---|
| Betreiber | | | |
| Commercialista | | | |
| Technisch | | | |
