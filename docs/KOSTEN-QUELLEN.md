# Kosten und Pflichten – Quellen

Stand der Recherche: **02.12.2026** (Abrufdatum aller Quellen, falls nicht anders angegeben).
Alle Beträge wie von der Quelle angegeben (meist **zzgl. MwSt./IVA**). Preise ändern sich; vor jeder Buchung beim
Anbieter prüfen. **Keine Rechts- oder Steuerberatung** – Abschnitt 5 dient nur der Orientierung und ersetzt nicht
die Prüfung durch Commercialista / Camera di Commercio / SUAP.

Kennzeichnung: **[offiziell]** = Seite des Anbieters bzw. der Behörde · **[Dritte]** = Fachportal, Presse, Ratgeber ·
**nicht bestätigt** = keine belastbare Quelle gefunden.

Für das Projekt: Geldbeträge im Code als Integer-Cent, Sätze in Basispunkten (`src/lib/money.ts`). Beispiel:
1,5 % + 0,25 € = 150 bp + 25 Cent.

---

## 1. Einmalige Kosten

| Position | Betrag | Quelle | Bemerkung |
|---|---|---|---|
| Domain `.it` – 1. Jahr (OVHcloud) | 2,99 € + IVA | https://www.ovhcloud.com/it/domains/tld/it/ [offiziell] | Verlängerung siehe §2 |
| Domain `.com` – 1. Jahr (OVHcloud) | 8,49 € + IVA | https://www.ovhcloud.com/it/domains/tld/com/ [offiziell] | Verlängerung siehe §2 |
| Domain (allgemein) – 1. Jahr (Aruba) | 0,99 € + IVA, Verlängerung 11,99 € + IVA | https://hosting.aruba.it/en/domains/domain-registration/ (Suchauszug) [offiziell] | Preis speziell für `.it` nicht bestätigt |
| PEC-Postfach Aruba „Standard“ – 1. Jahr | 5,00 € + IVA (6,10 € inkl.) | https://www.money.it/pec-piu-economica-quanto-costa-quale-scegliere [Dritte, Preisliste geprüft am 21.10.2026 laut Artikel] | offizielle Seite nicht abgerufen |
| CONAI-Beitritt (Verpackungen), falls Pflicht | fester Anteil 5,16 €; variabler Anteil nur ab > 500.000 € Vorjahresumsatz | CONAI-Leitfäden 2015–2024, z. B. https://conai.org/download/guida-al-contributo-ambientale-2024-abstract [offiziell, Wert für 2026 nicht bestätigt] | Ob ein Dropshipper ohne eigenen Versand beitreten muss: **nicht bestätigt**, mit Commercialista klären |
| Lieferanten-Einrichtung BigBuy | 45 € (Händlerbund) bzw. 89–90 € (andere Dritte) | https://www.haendlerbund.de/de/ratgeber/online-handel-business/4229-dropshipping-anbieter (Stand 24.11.2026) [Dritte]; https://dodropshipping.com/bigbuy-pricing-plans/ [Dritte] | widersprüchlich, offiziell „auf Anfrage“ |
| CJdropshipping Prüfgebühr DE-Lager | 2,20 USD je neuer SKU (nur bei eingelagerter Ware) | https://cjdropshipping.com/service-fee [offiziell] | nur bei eigenem Bestand im CJ-Lager |
| Gewerbeanmeldung (ComUnica/SCIA) | Gebühren/Bollo **nicht bestätigt** | – | bei Camera di Commercio bzw. Commercialista erfragen |
| SPID / CIE (für Fatture e Corrispettivi) | in dieser Recherche nicht geprüft | – | – |

---

## 2. Monatliche und jährliche Kosten

### 2.1 Server (kleiner Linux-Server, EU)

| Anbieter | Tarif | Leistung | Preis | Standorte | Quelle |
|---|---|---|---|---|---|
| OVHcloud | VPS-1 (Reihe „VPS 2027“) | 2 vCores, 4 GB RAM, 40 GB NVMe, 500 Mbit/s, unbegrenzter Traffic, tägliches Backup | **3,81 € + IVA / Monat** (4,65 € inkl.) | Standorte im abgerufenen Text abgeschnitten (Mailand nicht bestätigt) | https://www.ovhcloud.com/it/vps/ [offiziell] |
| OVHcloud | VPS-2 | 4 vCores, 8 GB RAM, 75 GB NVMe | 7,21 € + IVA / Monat | wie oben | wie oben |
| netcup | VPS 500 G12.5 | 2 vCores, 4 GB RAM, 64 GB SSD | **8,26 € netto / Monat** (12-Monats-Vertrag; Laufzeiten 1/24 Monate wählbar) | Wien, Nürnberg, Amsterdam (u. a.) | https://www.netcup.com/en/server/vps [offiziell] |
| Hetzner | CX23 (Cost-Optimized) | 2 vCPU, 4 GB RAM, 40 GB, 20 TB | 5,99 € netto / Monat – **am 02.12.2026 „currently unavailable“** | Falkenstein, Nürnberg, Helsinki | https://www.hetzner.com/cloud/cost-optimized/ [offiziell] |
| Hetzner | CPX22 (Regular Performance) | 2 vCPU, 4 GB RAM, 80 GB, 20 TB | ab 16,99 € netto / Monat (HEL1), inkl. IPv4 – **ebenfalls „currently unavailable“** | wie oben | https://www.hetzner.com/cloud/regular-performance/ [offiziell] |
| Aruba Cloud (IT) | O-Reihe (z. B. O4A8) | 4 vCPU, 8 GB RAM, 80 GB NVMe | Preis **nicht bestätigt** (Dritte: 6,29 € bzw. 11,79 €/Monat) | Rechenzentrum in Italien | https://www.arubacloud.com/vps/ [offiziell, Preis nicht abgerufen] |

Empfehlung Größenordnung: Next.js + PostgreSQL + Worker im Container (`docker-compose.yml`) brauchen nach
Erfahrung mindestens 2 vCPU / 4 GB RAM – **Annahme, nicht gemessen**. Zusätzlich Backup-Speicher außerhalb des
Servers einplanen (Preis je nach Anbieter, nicht recherchiert).

### 2.2 Domain, PEC, E-Mail-Versand

| Position | Betrag | Quelle |
|---|---|---|
| `.it` Verlängerung (OVHcloud) | 8,99 € + IVA / Jahr | https://www.ovhcloud.com/it/domains/tld/it/ [offiziell] |
| `.com` Verlängerung (OVHcloud) | 14,29 € + IVA / Jahr | https://www.ovhcloud.com/it/domains/tld/com/ [offiziell] |
| PEC Aruba Standard Verlängerung | 9,90 € + IVA / Jahr (12,08 € inkl.), 1 GB | https://www.money.it/pec-piu-economica-quanto-costa-quale-scegliere [Dritte] |
| SMTP Brevo – Gratisstufe | 0 €; **300 E-Mails/Tag**, SMTP-Relay und API enthalten; Mails tragen „Sent with Brevo“-Hinweis | https://www.brevo.com/free-smtp-server/, https://help.brevo.com/hc/en-us/articles/208580669 [offiziell] |
| SMTP Mailjet – Gratisstufe | 0 €; **6.000 E-Mails/Monat, 200/Tag**, APIs + SMTP-Relay; Mailjet-Logo erst im bezahlten Tarif entfernbar (abgeleitet) | https://www.mailjet.com/pricing/ [offiziell] |

Hinweis: Die Gratisstufen reichen für Bestell-/Versandmails eines kleinen Shops; beim Überschreiten des Tageslimits
werden Mails verzögert. Die Job-Warteschlange des Projekts (Wiederholung) fängt das auf.

### 2.3 FatturaPA-Übermittlung

| Variante | Kosten | Quelle |
|---|---|---|
| Agenzia delle Entrate – Portal **„Fatture e Corrispettivi“** (Erstellen, Übermitteln über SdI, Abrufen) | **kostenlos** | https://www1.agenziaentrate.gov.it/web_app_entrate/fatturazione_elettronica.html [offiziell] |
| Kostenlose Archivierung (conservazione) der Agenzia | kostenlos nach Beitritt (Vereinbarung, Laufzeit 3 Jahre, verlängerbar; Aufbewahrung 15 Jahre) | https://www.dirittobancario.it/wp-content/uploads/sites/default/files/allegati/la_fattura_elettronica_e_i_servizi_gratuiti_dellagenzia_delle_entrate.pdf [Dritte, gibt AdE-Leitfaden wieder; Stand älter, 2018–2021] |
| Intermediär / Software-Anbieter mit SdI-Kanal | **nicht bestätigt** (nicht recherchiert, kostenpflichtig) | – |

Für NEXORA: Der Shop erzeugt FatturaPA-XML (`src/server/accounting`). Ohne Intermediär werden die XML-Dateien über
das kostenlose Portal hochgeladen (manuell). Eine automatische Übermittlung (SdI-Kanal/Intermediär) wäre
kostenpflichtig und ist laut Auftrag ausgeschlossen.

### 2.4 Lieferanten-Abos (Übersicht, Details in `LIEFERANTEN.md`)

| Anbieter | Betrag | Quelle |
|---|---|---|
| BigBuy Pack Ecommerce | offiziell „auf Anfrage“; Dritte 69–89 €/Monat | siehe `LIEFERANTEN.md` §2.1 |
| CJdropshipping | 0 € Grundnutzung [offiziell Blog]; bezahlte Stufen 15,99–59,99 USD/Monat nur [Dritte] | https://cjdropshipping.com/blogs/cj-news/What-is-CJdropshipping |
| Syncee | 39,99 / 59,99 / 99,99 USD/Monat [offiziell] – für eigenen Shop ungeeignet | https://syncee.com/pricing/ |
| vidaXL Dropshipping | ca. 30 €/Monat [Dritte] | https://apps.shopify.com/vidaxl-dropshipping |
| BDroppy | 82,50–99 USD/Monat [Dritte] | https://apps.shopify.com/bdroppy-fashion-dropshipping |

### 2.5 Pflichtabgaben (Italien, Orientierung)

| Position | Betrag 2026 | Quelle |
|---|---|---|
| Diritto annuale Camera di Commercio – Einzelunternehmen, **Sezione speciale** | 52,80 € → gerundet **53,00 €** (Sitz), 11,00 € je lokale Einheit | https://nu.camcom.it/.galleries/doc-camera/DIRITTO-ANNUALE-2026-IMPORTI.pdf [offiziell] |
| Diritto annuale – Einzelunternehmen, **Sezione ordinaria** | 100,00 € Grundbetrag; mit 20 % Zuschlag (DM 17.03.2026) **120,00 €**; Kammer Neapel ohne Zuschlag | https://tn.camcom.it/sites/default/files/uploads/documents/DirittoAnnuale/Diritto%20annuale%202026%20tabella%20imprese%20gi%C3%A0%20iscritte%201%20.pdf, https://www.na.camcom.gov.it/sites/default/files/contenuto_redazione/mail%20diritto%20annuale%202026%20ORDINARIA.pdf [offiziell] |
| INPS Gestione Commercianti – Mindestbeitrag | Mindesteinkommen 18.808 €; Mindestbeitrag **4.611,64 €/Jahr** (Raten 16.05., 20.08., 16.11.2026, 16.02.2027) | INPS-Rundschreiben Nr. 14 vom 09.02.2026, https://www.inps.it/it/it/inps-comunica/notizie/dettaglio-news-page.news.2026.02.gestioni-artigiani-e-commercianti-i-contributi-per-il-2026.html [offiziell]; https://www.informazionefiscale.it/contributo-minimo-INPS-artigiani-commercianti-2026-importo-scadenza [Dritte] |
| INPS-Ermäßigung für forfettari | 35 % auf Antrag (Frist Ende Februar) laut Dritten; andere Quelle nennt 50 % für Neugründungen, nicht kumulierbar – **nicht bestätigt** | https://www.partitaiva.it/contributi-inps-artigiani-commercianti-2026/ [Dritte] |
| Commercialista | **nicht bestätigt** (nicht recherchiert) | – |

Welche Sektion (ordinaria/speciale) für ein Online-Einzelunternehmen gilt, hängt von der Eintragung ab –
**nicht bestätigt**.

---

## 3. Kosten je Transaktion

### 3.1 Stripe – Konto in Italien (Standardpreise)

Quelle für alle Zeilen: https://stripe.com/it/pricing [offiziell], Radar: https://stripe.com/it/radar/pricing [offiziell].

| Position | Gebühr | In Basispunkten / Cent |
|---|---|---|
| Standard-Karten EWR | **1,5 % + 0,25 €** | 150 bp + 25 ct |
| Premium-Karten EWR | **2,8 % + 0,25 €** | 280 bp + 25 ct |
| Karten aus dem Vereinigten Königreich | **2,5 % + 0,25 €** | 250 bp + 25 ct |
| Internationale Karten | **3,15 % + 0,25 €** | 315 bp + 25 ct |
| Währungsumrechnung (wenn nötig, UK/international) | **+2 %** | +200 bp |
| Link (EWR-Karten) | wie Standard/Premium | – |
| Rückbuchung (Dispute) erhalten | **20,00 €** je Fall | 2000 ct |
| Manuelle Antwort auf Dispute | 20,00 €, nur bei Gewinn erstattet | 2000 ct |
| Schiedsverfahren | 20,00 €, nicht erstattet; ggf. Netzwerkgebühren | 2000 ct |
| Smart Disputes (optional) | 30 % des gewonnenen Betrags | 3000 bp |
| Radar Lite | in Payments enthalten | 0 |
| Radar Standard / Plus / Pro (optional) | 0,05 € / 0,07 € / 0,09 € je geprüfter Transaktion; Pro zusätzlich 0,004 € je Missbrauchsereignis | 5 / 7 / 9 ct |
| Stripe Tax (optional) | 0,5 % je Transaktion (Dashboard/Checkout) | 50 bp |
| Stripe Checkout | im Payments-Preis enthalten | 0 |
| Rechnungen nach Zahlung (Checkout, optional) | 0,4 %, max. 2,00 USD je Rechnung | 40 bp |
| Standard-Auszahlung | kostenlos | 0 |
| Sofortauszahlung (optional) | 1 %, mind. 0,50 € | 100 bp, min. 50 ct |
| Klarna (optional) | ab 4,99 % + 0,40 € | 499 bp + 40 ct |

Achtung: Der Satz für **Premium-Karten EWR (2,8 %)** weicht vom älteren Stripe-Hinweis zur EWR-Preisänderung
(1,9 % + 0,25 €) ab: https://support.stripe.com/questions/pricing-updates-for-businesses-based-in-the-european-economic-area-(eea).
Maßgeblich ist die aktuelle Preisseite bzw. das Stripe-Dashboard. Falls Gebührensätze im Code oder in
`docs/STRIPE.md` hinterlegt sind, mit diesen Werten abgleichen.

Rechenbeispiel (nur Arithmetik): Bestellung 49,90 € mit Standard-EWR-Karte → 0,015 × 49,90 € + 0,25 € = 0,7485 € +
0,25 € ≈ **1,00 €** Gebühr.

### 3.2 Lieferanten je Bestellung (Beispiele, nur bei eingelagerter Ware)

| Position | Betrag | Quelle |
|---|---|---|
| CJ Ausgangsgebühr DE-Lager 0–0,5 kg | 0,34 USD je Bestellung | https://cjdropshipping.com/service-fee [offiziell] |
| CJ Ausgangsgebühr PL-Lager 0–0,5 kg | 1,01 USD | wie oben |
| CJ Etikett DE | 0,54 USD je Stück | wie oben |
| BDroppy Versand EU | ab 6,90 € | https://www.bdroppy.com/ [offiziell] |
| BigBuy / vidaXL Versand je Bestellung | **nicht bestätigt** | – |

### 3.3 Importabgaben bei Ware aus Drittländern

| Position | Betrag | Quelle |
|---|---|---|
| EU-Zoll auf Sendungen ≤ 150 € (seit 01.07.2026, befristet bis 01.07.2028) | **3 € je Artikel** (Kommission: „per item“; Auslegung „je Warenkategorie“ bei Dritten) | https://taxation-customs.ec.europa.eu/news/guidance-and-legal-text-temporary-flat-fee-low-value-imports-which-will-apply-until-1-july-2028-2026-06-08_en, https://trade.ec.europa.eu/access-to-markets/en/news/eu-applies-eu3-customs-duty-item-low-value-e-commerce-consignments [offiziell] |
| Italienischer Beitrag 2 € je Sendung ≤ 150 € aus Nicht-EU (L. 199/2025, c. 126–128) | mehrfach verschoben; laut Bericht vom 09.11.2026 sieht der Haushaltsentwurf 2027 die **Abschaffung** vor – Stand **nicht bestätigt** | https://www.fiscal-focus.it/news,189822, https://www.ipsoa.it/documents/quotidiano/2026/01/14/piccole-spedizioni-regole-applicare-contributo-2-euro [Dritte] |
| Einfuhr-MwSt. | italienische IVA auf den Warenwert (über IOSS oder bei Einfuhr) | siehe §5.4 |

---

## 4. Steuerliche Kostenhinweise (forfettario) – nur Orientierung

### 4.1 Einkauf bei EU-Lieferanten (z. B. BigBuy ES, vidaXL NL)

- Unter **10.000 €** innergemeinschaftlicher Erwerbe (Vorjahr und laufendes Jahr) gilt in der Regel die MwSt. des
  Lieferlandes; darüber muss der forfettario die Rechnung per Reverse Charge (Dokumenttyp **TD18**) integrieren und
  die italienische IVA per F24 (Code 6493) bis zum 16. des Folgemonats zahlen; Eintragung in VIES nötig.
  Quellen: https://www.fattureincloud.it/guida-regime-forfettario/fattura-estera/,
  https://www.fiscoetasse.com/rassegna-stampa/32179-forfetari-e-acquisti-intra-ue-di-beni-e-servizi-come-fare [Dritte].
- Für **Dienstleistungen** aus der EU (z. B. Stripe-Gebühren aus Irland, Server-Abos) gilt keine Schwelle, Dokumenttyp
  **TD17** [Dritte, gleiche Quellen]. Ob für Stripe-Gebühren (Zahlungsdienst, ggf. steuerbefreit) Besonderheiten
  gelten: **nicht bestätigt**.
- Folge für die Kalkulation: Ein forfettario kann Vorsteuer nicht abziehen; gezahlte IVA ist **Kostenbestandteil**.

### 4.2 Verkauf an Verbraucher in anderen EU-Ländern

Fernverkäufe über 10.000 €/Jahr EU-weit lösen MwSt. im Bestimmungsland (OSS) aus. Wie das mit dem regime forfettario
zusammenwirkt, ist in dieser Recherche **nicht bestätigt** – zwingend mit Commercialista klären, bevor DE/FR/ES als
Lieferländer freigeschaltet werden. Allgemeine OSS-Info: https://vat-one-stop-shop.ec.europa.eu/one-stop-shop_en [offiziell].

---

## 5. Rechtliche Pflichten (Orientierung, keine Rechtsberatung)

### 5.1 GPSR – Verordnung (EU) 2023/988

- Gilt seit **13.12.2024** in der gesamten EU. Quelle: https://eur-lex.europa.eu/eli/reg/2023/988/oj/eng [offiziell].
- **Art. 19 (Fernabsatz)** – Online-Angebote müssen klar und sichtbar enthalten (sinngemäß):
  1. a) Name, eingetragener Handelsname oder eingetragene Marke des **Herstellers** sowie Post- und E-Mail-Adresse;
  2. b) wenn der Hersteller nicht in der EU niedergelassen ist: Name, Post- und E-Mail-Adresse der
     **verantwortlichen Person** (Art. 16 Abs. 1 GPSR bzw. Art. 4 Abs. 1 VO (EU) 2019/1020);
  3. c) Angaben zur **Identifizierung des Produkts**, einschließlich **Abbildung**, Typ und sonstiger Produktkennung;
  4. d) **Warn- und Sicherheitshinweise**, die auf dem Produkt/der Verpackung stehen oder beiliegen müssen, in einer
     für Verbraucher leicht verständlichen Sprache, die der jeweilige Mitgliedstaat festlegt.
- **Art. 16**: Ein Produkt darf nur in Verkehr gebracht werden, wenn ein in der EU niedergelassener Wirtschaftsakteur
  dafür verantwortlich ist (Prüfpflichten, Kontaktangaben auf Produkt/Verpackung/Begleitdokument).
- **Art. 12 (Händler)**: Vor dem Bereitstellen prüfen, ob Hersteller/Einführer ihre Kennzeichnungs-, Kontakt- und
  Anleitungspflichten erfüllt haben; bei Verdacht auf unsichere Produkte nicht verkaufen; bei gefährlichen Produkten
  Hersteller informieren, an Rückrufen mitwirken, Behörden über das **Safety Business Gateway** informieren.
- Erläuterungen der Kommission: https://webgate.ec.europa.eu/safety/consumers/consumers_safety_gate/obligationsForBusinesses/documents/Q&A.pdf [offiziell].
- Folge für NEXORA: Produktdaten aus Lieferantenfeeds müssen die Art.-19-Felder liefern; fehlen sie, ist das Produkt
  nicht verkaufsfähig (siehe `LIEFERANTEN.md` §4.3).

### 5.2 Registrierung / SCIA für E-Commerce in Italien

- E-Commerce (Verkauf an Verbraucher) fällt unter die „forme speciali di vendita“ (D.Lgs. 114/1998, Art. 18 –
  Wortlaut in dieser Recherche **nicht direkt geprüft**) und D.Lgs. 70/2003; der Codice del Consumo gilt bei B2C.
  Quelle: https://www.rm.camcom.it/moduli/output_immagine.php?id=10717 [offiziell, Camera di Commercio Roma].
- Merkblatt der Region Emilia-Romagna zu E-Commerce/Versandhandel (SCIA, Voraussetzungen; bei Lebensmitteln
  berufliche Voraussetzungen nach Art. 71 D.Lgs. 59/2010):
  https://imprese.regione.emilia-romagna.it/semplificazione-e-sportello-unico/schede-attivita-imprenditoriali/commercio-sede-fissa-e-aree-pubbliche-forme-speciali-di-vendita-quotidiani-e-periodici/e-commerce_vendita_per_corrispondenza_televisione_ed_altri_sistemi_di_comunicazione_scheda_informativa.pdf [offiziell].
- Einreichung der SCIA direkt beim **SUAP** (impresainungiorno.gov.it) oder zusammen mit **ComUnica** über das
  Handelsregister: https://www.mn.camcom.gov.it/files/SUAP/Circolare1.pdf [offiziell, CCIAA Mantova].
- Regionale Unterschiede möglich – zuständigen SUAP der Gemeinde fragen.

### 5.3 ATECO-Code (Klassifikation ATECO 2025, gültig seit 01.04.2025)

- Der frühere Code **47.91.10** („commercio al dettaglio di qualsiasi tipo di prodotto effettuato via internet“) ist
  in ATECO 2025 für den Online-Handel **entfallen**; die Unterscheidung nach Vertriebskanal wurde aufgegeben, der Code
  richtet sich nach der **Warengruppe** (z. B. Schuhe 47.72.11). Laut Ipsoa entspricht der alte Code jetzt bis zu
  96 möglichen neuen Codes.
  Quellen: https://sni.unioncamere.it/sites/default/files/approfondimento/documenti/ATECO%202025.pdf [offiziell,
  Unioncamere], https://www.ipsoa.it/documents/quotidiano/2025/03/11/ateco-2025-e-commerce-passa-1-96-codici [Dritte],
  ISTAT-Leitlinien: https://www.istat.it/wp-content/uploads/2025/10/Ateco-2025.-1.-Linee-guida-tecnico-metodologiche-Ebook.pdf [offiziell].
- Einige Ratgeber nennen weiterhin 47.91.10 – veraltet. Der passende Code hängt vom Sortiment ab und hat Folgen für den
  Rentabilitätskoeffizienten im regime forfettario: **mit Commercialista festlegen**.

### 5.4 IOSS und Ware aus Drittländern

- **IOSS** vereinfacht Erklärung und Zahlung der MwSt. für Fernverkäufe importierter Waren in Sendungen **bis 150 €**
  (Schwelle je Sendung); Verkäufer ohne EU-Sitz brauchen einen Vertreter (Intermediär); verbrauchsteuerpflichtige
  Waren ausgeschlossen. Quelle: https://ec.europa.eu/taxation_customs/ioss_en [offiziell].
- Relevanz für NEXORA (Sitz Italien): Wird Ware **direkt aus China** an EU-Kunden geschickt, ist NEXORA Fernverkäufer
  importierter Waren. Ohne IOSS fällt die Einfuhr-MwSt. bei Zustellung an (Kunde zahlt nach, schlechte Erfahrung).
  Zusätzlich seit **01.07.2026** **3 € Zoll je Artikel** bei Sendungen ≤ 150 € (siehe §3.3). Bei IOSS ist der
  IOSS-Nutzer Zollschuldner für diesen Betrag (laut Baker McKenzie [Dritte]).
- Ein Kommissionsvorschlag will die 150-€-Grenze auch für die MwSt. abschaffen (Ratsdokument 2026) – **noch kein
  geltendes Recht**: https://data.consilium.europa.eu/doc/document/ST-15179-2026-INIT/en/pdf [offiziell].
- Ab **01.11.2026** sind Produktkennungen in Zollanmeldungen für Kleinsendungen verpflichtend (laut Dritten) –
  **nicht bestätigt**.
- Praktische Folge: **EU-Lager bevorzugen** (kein Import durch NEXORA, keine 3-€-Abgabe, kürzere Laufzeit).

### 5.5 Weitere Pflichten mit möglichen Kosten (nur genannt)

| Pflicht | Kurzbeschreibung | Quelle |
|---|---|---|
| CONAI (Verpackungen IT) | Händler/Vertreiber verpackter Waren gelten als „utilizzatori“; Beitritt mit 5,16 € fest (Stand Leitfäden bis 2024) | https://conai.org/download/guida-al-contributo-ambientale-2024-abstract [offiziell] |
| LUCID (Verpackungen DE) | Bei Versand nach Deutschland Registrierung prüfen | https://www.verpackungsregister.org/verpackungsregister-lucid/anleitungen/registerabruf [offiziell] |
| RAEE / WEEE (Elektrogeräte) | Händler inkl. Online-Verkauf: kostenlose Rücknahme „uno contro uno“, Informationspflicht; Bußgeld 150–400 € je Stück bei Verstoß; Registerpflichten (DM 144/2024) **nicht bestätigt** | https://www.fi.camcom.gov.it/sites/default/files/uploads/Registri_Albi_Certificazioni/Ambiente/pdf/GUIDA%20ALLA%20GESTIONE%20DEI%20RAEE.pdf [offiziell], https://europa.eu/youreurope/business/product-requirements/recycling-waste-management/weee-responsibilities/index_it.htm [offiziell] |
| Datenschutz bei Weitergabe an Lieferanten | Weitergabe von Kundenadressen DSGVO-konform regeln (Auftragsverarbeitung/Empfänger) | https://ohn.haendlerbund.de/recht/rechtsfragen/dropshipping-vertraegen-retouren-produkthaftung [Dritte] |

---

## 6. Offene Punkte (vor Start klären)

1. BigBuy-Pack-Preis und Bedingungen (offiziell nur auf Anfrage).
2. Gebühren für Gewerbeanmeldung, SCIA, Bollo; Kosten Commercialista.
3. Passender ATECO-2025-Code und Sektion im Handelsregister (ordinaria/speciale).
4. Zusammenspiel forfettario und OSS bei Verkäufen nach DE/FR/ES.
5. CONAI-Pflicht für reinen Dropshipper; RAEE-Registerpflicht bei Elektrogeräten.
6. Aktueller Stand des italienischen 2-€-Beitrags auf Kleinsendungen.
7. Premium-Karten-Satz bei Stripe im eigenen Dashboard bestätigen (2,8 % laut Preisseite).
