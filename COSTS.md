# Kosten – NEXORA

**Stand: 02.12.2026.** Zusammenfassung aus [docs/KOSTEN-QUELLEN.md](docs/KOSTEN-QUELLEN.md); dort stehen alle
Quellen mit Adresse, weitere Positionen und die Pflichten im Einzelnen. Lieferanten im Detail:
[docs/LIEFERANTEN.md](docs/LIEFERANTEN.md).

> - **Keine Verträge abgeschlossen**, nichts gekauft, kein Konto eröffnet. Alle Beträge sind Angebotspreise
>   der Quellen und vor jeder Buchung beim Anbieter zu prüfen.
> - Beträge wie von der Quelle angegeben, meist **zzgl. IVA**. Ein forfettario kann Vorsteuer nicht abziehen –
>   gezahlte IVA ist dann Kostenbestandteil.
> - Kennzeichnung: **[offiziell]** Anbieter/Behörde · **[Dritte]** Fachportal/Presse · **Schätzung** eigene
>   Annahme oder Rechnung · **nicht bestätigt** keine belastbare Quelle.
> - Keine Steuer- oder Rechtsberatung. Verbindlich klärt der Commercialista bzw. die Camera di Commercio / SUAP.

## 1. Pflichtkosten in Italien (Einzelunternehmen, Orientierung)

| Position | Betrag | Kennzeichnung |
|---|---|---|
| INPS Gestione Commercianti – Mindestbeitrag 2026 | 4.611,64 €/Jahr (Mindesteinkommen 18.808 €; Raten 16.05., 20.08., 16.11.2026, 16.02.2027) | [offiziell] INPS-Rundschreiben Nr. 14 vom 09.02.2026 |
| INPS-Ermäßigung forfettari | 35 % auf Antrag laut Dritten; andere Angabe 50 % für Neugründungen | nicht bestätigt |
| Diritto annuale Camera di Commercio – Sezione speciale | 53,00 €/Jahr (Sitz), 11,00 € je lokale Einheit | [offiziell] |
| Diritto annuale – Sezione ordinaria | 120,00 €/Jahr mit 20 % Zuschlag (100,00 € Grundbetrag) | [offiziell] |
| PEC-Postfach (Aruba Standard) | 5,00 € + IVA 1. Jahr, danach 9,90 € + IVA/Jahr | [Dritte] |
| FatturaPA über Portal „Fatture e Corrispettivi“ | kostenlos (Upload von Hand) | [offiziell] |
| Archivierung (conservazione) der Agenzia | kostenlos nach Beitritt | [Dritte, ältere Quelle] |
| SdI-Kanal / Intermediär (automatische Übermittlung) | nicht recherchiert, kostenpflichtig; laut Auftrag ausgeschlossen | nicht bestätigt |
| CONAI (Verpackungen) | 5,16 € fest; Pflicht für reinen Dropshipper offen | [offiziell, Wert 2026 nicht bestätigt] |
| Gewerbeanmeldung (ComUnica/SCIA), Bollo | – | nicht bestätigt |
| Commercialista | – | nicht bestätigt (nicht recherchiert) |

Welche Sektion (ordinaria/speciale) gilt und ob INPS Commercianti anfällt, hängt von der Eintragung ab –
mit dem Commercialista klären.

## 2. Stripe-Gebühren (Konto in Italien)

Quelle: https://stripe.com/it/pricing und https://stripe.com/it/radar/pricing [offiziell], abgerufen 02.12.2026.

| Position | Gebühr |
|---|---|
| Standard-Karten EWR | 1,5 % + 0,25 € |
| Premium-Karten EWR | 2,8 % + 0,25 € (weicht von einem älteren Stripe-Hinweis mit 1,9 % ab – im eigenen Dashboard bestätigen) |
| Karten aus dem Vereinigten Königreich | 2,5 % + 0,25 € |
| Internationale Karten | 3,15 % + 0,25 €; Währungsumrechnung + 2 % |
| Rückbuchung (Dispute) | 20,00 € je Fall |
| Radar Lite, Checkout, Standard-Auszahlung | enthalten bzw. kostenlos |
| optional: Radar Standard/Plus/Pro | 0,05 / 0,07 / 0,09 € je geprüfter Transaktion |
| optional: Stripe Tax | 0,5 % je Transaktion |
| optional: Sofortauszahlung | 1 %, mindestens 0,50 € |
| optional: Klarna | ab 4,99 % + 0,40 € |

Rechenbeispiel (nur Arithmetik): 49,90 € mit Standard-EWR-Karte → 0,015 × 49,90 € + 0,25 € ≈ **1,00 €**.

## 3. Server und Betrieb

| Position | Betrag | Kennzeichnung |
|---|---|---|
| OVHcloud VPS-1 (2 vCores, 4 GB RAM, 40 GB NVMe) | 3,81 € + IVA/Monat | [offiziell]; Standort Mailand nicht bestätigt |
| OVHcloud VPS-2 (4 vCores, 8 GB RAM) | 7,21 € + IVA/Monat | [offiziell] |
| netcup VPS 500 G12.5 (2 vCores, 4 GB RAM) | 8,26 € netto/Monat (12-Monats-Vertrag) | [offiziell] |
| Hetzner CX23 / CPX22 | 5,99 € bzw. ab 16,99 € netto/Monat – am 02.12.2026 „currently unavailable“ | [offiziell] |
| Aruba Cloud (Rechenzentrum Italien) | Preis nicht abgerufen | nicht bestätigt |
| Mindestgröße für Shop + PostgreSQL + Worker | 2 vCPU / 4 GB RAM | **Schätzung**, nicht gemessen |
| Backup-Speicher außer Haus | – | nicht recherchiert |
| Domain `.it` (OVHcloud) | 2,99 € + IVA 1. Jahr, danach 8,99 € + IVA/Jahr | [offiziell] |
| Domain `.com` (OVHcloud) | 8,49 € + IVA 1. Jahr, danach 14,29 € + IVA/Jahr | [offiziell] |
| SMTP Brevo / Mailjet Gratisstufe | 0 € (300 Mails/Tag bzw. 6.000/Monat, 200/Tag; mit Anbieterhinweis) | [offiziell] |
| HTTPS-Zertifikat (Let's Encrypt über Caddy) | 0 € | im Projekt eingebunden (`deploy/Caddyfile`) |

## 4. Lieferanten

| Anbieter | Betrag | Kennzeichnung |
|---|---|---|
| BigBuy Pack Ecommerce | offiziell „auf Anfrage“; Dritte 69–89 €/Monat; Einrichtung 45 € bzw. 89–90 € | [Dritte], widersprüchlich |
| CJdropshipping | Grundnutzung 0 € [offiziell Blog]; bezahlte Stufen 15,99–59,99 USD/Monat [Dritte]; Lagergebühren nur bei eingelagerter Ware (z. B. DE 0,34 USD je Bestellung 0–0,5 kg) | gemischt |
| Syncee | 39,99 / 59,99 / 99,99 USD/Monat – für eigenen Shop ungeeignet | [offiziell] |
| vidaXL Dropshipping | ca. 30 €/Monat | [Dritte] |
| BDroppy | 82,50–99 USD/Monat; Versand EU ab 6,90 € | [Dritte] / [offiziell] |
| BigBuy / vidaXL Versand je Bestellung | – | nicht bestätigt |

Ware aus Drittländern: seit 01.07.2026 EU-Zoll 3 € je Artikel bei Sendungen ≤ 150 € [offiziell]; dazu
Einfuhr-IVA (IOSS). Der italienische 2-€-Beitrag je Kleinsendung ist im Stand nicht bestätigt. Folge laut
Recherche: EU-Lager bevorzugen.

## 5. Beispiel: feste Kosten im ersten Jahr (Schätzung)

Nur Arithmetik aus den Zeilen oben, **ohne** Commercialista, Gewerbeanmeldung, Lieferanten-Abos und
transaktionsabhängige Kosten; Annahme Sezione speciale und INPS-Mindestbeitrag ohne Ermäßigung.

| Position | Betrag |
|---|---|
| INPS Mindestbeitrag | 4.611,64 € |
| Diritto annuale (Sezione speciale) | 53,00 € |
| Server OVHcloud VPS-1, 12 Monate | 45,72 € + IVA |
| Domain `.it` 1. Jahr | 2,99 € + IVA |
| PEC 1. Jahr | 5,00 € + IVA |
| **Summe** | **4.718,35 €**, davon 53,71 € zzgl. IVA (Schätzung) |

Der INPS-Beitrag macht den Großteil aus; ob und in welcher Höhe er anfällt, entscheidet die tatsächliche
Eintragung – mit dem Commercialista klären.

## 6. Offen vor dem Start

BigBuy-Konditionen; Gebühren Gewerbeanmeldung/SCIA/Bollo und Kosten Commercialista; ATECO-2025-Code und Sektion;
Zusammenspiel forfettario und OSS; CONAI- und RAEE-Pflichten; 2-€-Beitrag auf Kleinsendungen;
Premium-Karten-Satz im Stripe-Dashboard. Siehe [docs/KOSTEN-QUELLEN.md](docs/KOSTEN-QUELLEN.md), Abschnitt 6.
