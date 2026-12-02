# Lieferanten und Datenquellen – Recherche

Stand der Recherche: **02.12.2026** (alle Abrufdaten unten, falls nicht anders angegeben, = 02.12.2026).
Zweck: Entscheidungsgrundlage für Modul 05 (Lieferanten) und Modul 04 (Product Finder) laut `BUILD_STATUS.md`.
Methode: öffentliche Webseiten und Dokumentationen, **keine Registrierung, keine Formulare, keine Anfragen bei
Anbietern**. Viele Händlerbereiche (Preislisten, AGB, Feeds) sind nur nach Anmeldung sichtbar; diese Punkte sind
ausdrücklich als **„nicht bestätigt“** markiert.

Kennzeichnung der Quellen:

- **[offiziell]** – Seite oder Dokumentation des Anbieters selbst.
- **[Dritte]** – App-Store-Eintrag, Plugin-Anbieter, Testbericht, Fachportal. Nur Hinweis, nicht verbindlich.
- **nicht bestätigt** – keine belastbare Quelle gefunden; vor Vertragsabschluss beim Anbieter schriftlich klären.

Hinweis zum Abruf: `bigbuy.eu` (Preis- und Packseiten), `matterhorn-wholesale.com` und `griffati.com` haben den
automatisierten Abruf abgelehnt (HTTP 403/429). Die AliExpress-Open-Platform-Dokumentation lädt nur per JavaScript.
Für diese Anbieter stützen sich die Angaben teilweise auf Suchergebnis-Auszüge offizieller Seiten oder auf Dritte.

---

## 1. Vergleichstabelle

Legende: ✅ belegt · ⚠️ nur Dritte / teilweise · ❓ nicht bestätigt · ❌ laut Quelle nicht vorhanden

| Anbieter | API (Doku) | Feed | Bestellung per API | Tracking per API | Konto | Kosten (Quelle, Datum) | Lager EU / IT | Passt zu NEXORA (eigener Shop, Next.js) |
|---|---|---|---|---|---|---|---|---|
| **BigBuy** (ES) | ✅ REST/JSON, Sandbox, Key auf Anfrage | ✅ CSV/XML per FTP | ✅ | ✅ | Pflicht, kostenpflichtiges Pack | Packs „auf Anfrage“ [offiziell]; ab ca. 69–89 €/Monat + 45–90 € einmalig [Dritte, widersprüchlich] | ⚠️ ES (nicht offiziell geprüft), IT ❓ | **gut** – API für Eigenentwicklung gedacht |
| **CJdropshipping** (CN, global) | ✅ öffentliche Doku | API (Export ❓) | ✅ `createOrderV2/V3` | ✅ Logistik-Modul, Webhooks | Pflicht, Grundnutzung kostenlos | Plattform kostenlos [offiziell Blog]; Lagergebühren je Stück [offiziell] | ✅ DE, PL (+ weitere); IT ❌ nicht gefunden | **gut technisch**, Risiko Herkunft CN/Produktsicherheit |
| **Syncee** (HU) | ❌ keine Händler-API für eigene Shops gefunden | über Shop-Plattform | ❌ | nur für bestimmte Plattformen | Pflicht | 0 / 39,99 / 59,99 / 99,99 USD/Monat [offiziell] | je Lieferant | **ungeeignet** – nur Shopify, WooCommerce, Wix usw. |
| **vidaXL Dropshipping** (NL) | ⚠️ API-Token im Konto, öffentliche Doku ❓ | ⚠️ CSV/XML [Dritte] | ⚠️ (manuelle Freigabe im Konto nötig) [Dritte] | ❓ | Pflicht, Konto je Land [Dritte] | ca. 30 €/Monat [Dritte] | ✅ NL (Venlo) [offiziell Adresse]; IT ❓ | **mittel** – Doku vor Anbindung nötig |
| **AliExpress Open Platform** (CN) | ✅ `aliexpress.ds.*` (Doku nur mit JS) | ❌ | ✅ `aliexpress.ds.order.create` – Freigabe nötig | ⚠️ | Pflicht + App-Prüfung | API-Gebühr ❓; Produktpreise variabel | ⚠️ einige EU-Lager (ES/FR/PL) [Dritte] | **schwach** – Freigabe unsicher, Lieferzeiten, GPSR-Risiko |
| **BDroppy / Brandsdistribution** (IT) | ⚠️ „setup of the API“ im Plugin [Dritte], Doku ❓ | ✅ xls/csv/xml/json [offiziell] | ✅ automatische Synchronisierung [offiziell] | ❓ | Pflicht, Abo | ab 6,90 € Versand EU [offiziell]; Abo 82,50–99 USD/Monat [Dritte] | ✅ Versand aus Italien [offiziell] | **mittel** – Mode/Marken, Abo teuer |
| **Griffati / B2B Trade srl** (IT) | ❓ | ❓ | ⚠️ über Integratoren | ❓ | Pflicht | ab 79 €/Monat (bindCommerce), ab 90 USD/Monat (Shopify-App) [Dritte] | ⚠️ IT-Distributor [Dritte] | **unklar** – Markenmode, Konditionen anfragen |
| **MyShopCasa** (IT, Bordolano CR) | ❓ | ❓ | ❓ | ❓ | ❓ | ❓ | ⚠️ IT [Dritte] | **unklar** – nur Erwähnung gefunden |
| **zentrada** (DE) | ❓ | ❓ | ❓ | ❓ | Pflicht (B2B) | ❓ (Lieferantengebühren-Seite vorhanden) | DE ⚠️ | **unklar** |
| **Deuba** (DE) | ❓ | ⚠️ CSV [Dritte] | ❓ | ❓ | ❓ | ❓ | DE ⚠️ | **unklar** |
| **Kosatec** (DE ❓, IT-Hardware) | ❓ | ❓ | ❓ | ❓ | Fachhändler | ❓ | DE ⚠️ | **unklar** – keine öffentliche Doku gefunden |
| **Printful** (Print on Demand) | ✅ API für eigene Integration [offiziell] | – | ✅ | ✅ (❓ Detail) | Pflicht, ohne Monatsgebühr [offiziell] | keine Vorab-/Monatsgebühr [offiziell] | ✅ ES, LV laut Hilfe [offiziell]; Lagerdienst eingestellt [offiziell] | **gut für Eigenmarke**, anderes Geschäftsmodell |

---

## 2. Anbieter im Einzelnen

### 2.1 BigBuy (Spanien)

| Punkt | Angabe | Quelle |
|---|---|---|
| API | REST, JSON, Bearer-Token; Sandbox vorhanden; technische Referenz `https://api.bigbuy.eu/rest/doc`; „API_KEY is provided upon request using the contact form“ | Suchauszug der offiziellen Seite https://bigbuy.eu/en/api_bigbuy.html und des Leitfadens https://www.bigbuy.eu/public/doc/Guia_API_BigBuy_EN.pdf [offiziell] |
| Bestellung per API | Ja: Orders-API, Einzel- und Sammelbestellungen | https://bigbuy.eu/en/api_bigbuy.html (Suchauszug) [offiziell] |
| Tracking per API | Ja: „delivery tracking API“ | wie oben [offiziell] |
| Feed | Pack Ecommerce enthält „API and FTP CSV/XML catalogue access“, unbegrenzte Dropshipping-Sendungen, Mindestbestellung 0,01 € | Suchauszug https://bigbuy.eu/en/wholesaler-packs.html [offiziell] |
| Kontopflicht | Ja, kostenpflichtiges Pack | wie oben |
| Gebühren | Offiziell: Packs „on request“. Dritte: Ecommerce ab 69 €/Monat + 90 € einmalig, bzw. 89 €/Monat (Marketplaces 119 €/Monat) + 89 € Einrichtung; Händlerbund (Stand 24.11.2026): „einmalige Kontogebühr von 45 €“ – **Angaben widersprechen sich, nicht bestätigt** | https://dodropshipping.com/bigbuy-pricing-plans/, https://hertwill.com/alternatives/bigbuy, https://www.haendlerbund.de/de/ratgeber/online-handel-business/4229-dropshipping-anbieter [Dritte] |
| Connectoren | Plattform-Connectoren separat ca. 129–149 € [Dritte] – für NEXORA nicht nötig (eigene API-Anbindung) | https://www.itechguides.com/products/bigbuy/ [Dritte] |
| Lager | Spanien – in dieser Recherche **nicht offiziell bestätigt** (Händlerbund: Lagerort „nicht explizit“ genannt); Lager in Italien **nicht bestätigt** | Händlerbund (s. o.) |
| Lieferzeiten | **nicht bestätigt** (Express-Option laut Händlerbund) | Händlerbund (s. o.) |
| Rückgaben | Rückgabepolitik gegenüber Endkunden legt der Händler fest; BigBuy kauft Dropshipping-Retouren **nicht** zurück; Defekte/Transportschäden über RMA, Meldung binnen **5 Kalendertagen** | https://bigbuy.eu/en/guarantee.html, https://www.bigbuy.eu/academy/en/?p=506 [offiziell, Seitentext teilweise unvollständig] |
| Bildrechte | **nicht bestätigt** – Nutzungsbedingungen der Katalogbilder im Händlervertrag prüfen | – |
| Eignung IT / forfettario | Technisch gut (API + Sandbox). Einkauf aus Spanien = innergemeinschaftlicher Erwerb; ab 10.000 €/Jahr Reverse Charge mit italienischer IVA, die ein forfettario nicht abziehen kann (siehe `KOSTEN-QUELLEN.md` §4.1) | – |
| Risiken | Fixkosten vor dem ersten Verkauf; Retouren bleiben beim Händler; Trustpilot-Bewertungen gemischt (Meinungen, keine Tatsachen) | https://www.trustpilot.com/review/bigbuy.eu [Dritte] |

### 2.2 CJdropshipping

| Punkt | Angabe | Quelle |
|---|---|---|
| API | Öffentliche Doku mit Modulen Authentication, Product, Storage, Shopping (Bestellungen), Logistic, Dispute, Webhook, Shop u. a. | https://developers.cjdropshipping.com/en/api/introduction.html [offiziell] |
| Authentifizierung | API-Key → `POST /api2.0/v1/authentication/getAccessToken`; Header `CJ-Access-Token`; Access- und Refresh-Token je 180 Tage; **Limit 1 Aufruf/Sekunde (QPS = 1)** | https://developers.cjdropshipping.com/en/api/api2/api/auth.html [offiziell] |
| Bestellung per API | Ja: `POST /api2.0/v1/shopping/order/createOrderV2` bzw. `createOrderV3`; `payType=2` = sofort aus Guthaben bezahlen, `payType=3` = ohne Zahlung anlegen; Statusabfrage `GET /api2.0/v1/shopping/order/getOrderDetail` | https://developers.cjdropshipping.com/en/api/api2/api/shopping.html [offiziell] |
| Tracking per API | Logistic-Modul (u. a. „Look Up Replaced Tracking Number“), Webhooks | Doku-Einführung (s. o.) [offiziell] |
| Feed | Produktdaten über API; CSV-Export **nicht bestätigt** | – |
| Kontopflicht | Ja | – |
| Gebühren | Kernplattform ohne Monatsgebühr (CJ-Blog). Bezahlte Stufen (Plus/Prime/Advanced, 15,99–59,99 USD) **nur Dritte**. Lager-Servicegebühren je Lager, z. B. Ausgang 0–0,5 kg: DE 0,34 USD, PL 1,01 USD; Etikett DE 0,54 USD; Einlagerung erste 30 Tage frei; für Übersee-Lager mind. 10 Stück je Variante / 100 gesamt; kein Datum auf der Gebührenseite (Fußzeile ©2026) | https://cjdropshipping.com/blogs/cj-news/What-is-CJdropshipping [offiziell], https://cjdropshipping.com/service-fee [offiziell], https://www.alidrop.co/blogs/cj-dropshipping-review [Dritte] |
| Lager EU | Deutschland, Polen, (UK, NL, ES je nach Quelle); **Italien nicht gefunden** | https://www.cjdropshipping.com/blogs/cj-news/CJ-s-Global-Warehouses, https://cjdropshipping.com/blogs/dropshipping-knowledge/european-dropshipping-supplier [offiziell Blog] |
| Lieferzeiten | Aus EU-Lager laut CJ 3–7 Tage bzw. 1–5 Werktage (Blog), aus China 10–20+ Tage [Dritte] – **nicht bestätigt** | wie oben; https://ecommerceparadise.com/cjdropshipping-review-2026/ [Dritte] |
| Rückgaben / Bildrechte | **nicht bestätigt** (Dispute-Modul vorhanden) | – |
| Eignung IT / forfettario | Technisch sehr gut anbindbar. Steuerlich: Ware aus China = Import (Zoll, IOSS, 3-€-Zoll je Artikel seit 01.07.2026); Ware aus EU-Lager vermeidet das, Verkäufer-Rechnungsstellung und Lieferant-Sitz für Buchhaltung klären | `KOSTEN-QUELLEN.md` §5.4 |
| Risiken | Hersteller meist außerhalb der EU → GPSR verlangt EU-verantwortliche Person (Art. 16/19), oft nicht vorhanden; Produktsicherheit/CE; Lieferzeit aus CN; Vorkasse auf Guthaben | EUR-Lex 2023/988 |

### 2.3 Syncee

| Punkt | Angabe | Quelle |
|---|---|---|
| Tarife (Händler) | Free 0 $, Basic 39,99 $ (100 Produkte, 1 Lieferant), Pro 59,99 $ (250 Produkte), Business 99,99 $ (10.000 Produkte); 0 % Transaktionsgebühr in bezahlten Tarifen; 3 Tage Test; Abrechnung in USD | https://syncee.com/pricing/ [offiziell] |
| Unterstützte Shops | Shopify, WooCommerce, Wix, Squarespace, BigCommerce, Ecwid, EKM, KMO Shops, Jumpseller, Shoprenter – **eigener Shop nicht genannt** | https://syncee.com/pricing/ (FAQ) [offiziell] |
| API | **Keine Händler-API für eigene Shops gefunden** | Suche in https://help.syncee.com/ |
| Bestellung / Tracking | Bezahlte Bestellungen werden in den Shop des Lieferanten übertragen; automatische Tracking-Synchronisierung nur für Shopify, Ecwid, BigCommerce, Wix, sonst per E-Mail | https://help.syncee.com/en/articles/8929528-order-management, https://help.syncee.com/en/articles/8949707-where-can-i-check-if-the-supplier-fulfilled-the-order [offiziell] |
| Lager / Lieferzeit / Rückgabe / Bildrechte | je Lieferant unterschiedlich – **nicht bestätigt** | – |
| Eignung | **Für NEXORA ungeeignet**, solange kein eigener Shop unterstützt wird | – |

### 2.4 vidaXL Dropshipping (Niederlande)

| Punkt | Angabe | Quelle |
|---|---|---|
| Programm | Dropshipping-Konto bei vidaXL (nicht verwechseln mit dem vidaXL-Marktplatz auf Mirakl-Basis) | https://e-tailize.com/help/marketplaces/sell-on-vidaxl/ [Dritte] |
| API | API-Token im Dropshipping-Konto („My Account → Show API Token“), zusammen mit Konto-E-Mail; **öffentliche technische Doku nicht gefunden** | https://www.woosa.com/help/docs/how-does-my-vidaxl-dropshipping-account-work/ [Dritte] |
| Feed | CSV/XML; Bestand stündlich, Preise täglich [Dritte] | https://ecommerce-platforms.com/articles/dropxl-review [Dritte] |
| Bestellung per API | Über Woosa-Plugin werden Bestellungen übertragen, müssen aber im vidaXL-Konto **manuell freigegeben** werden [Dritte] | Woosa-Hilfe (s. o.) |
| Tracking per API | **nicht bestätigt** | – |
| Gebühren | 30 €/Monat, keine Provision [Dritte]; Zahlung angeblich nur per PayPal [Dritte] | https://apps.shopify.com/vidaxl-dropshipping, https://ecommerce-platforms.com/articles/dropshippingxl-by-vidaxl-review [Dritte] |
| Konto je Land | Separates Konto pro Verkaufsland [Dritte] | wie oben |
| Lager | vidaXL Europe B.V., Venlo (NL) als Adresse belegt; Lieferzeit Italien **nicht bestätigt** | https://www.vidaxl.si/…/returns_conditions/SI.pdf [offiziell] |
| Rückgaben | EU-Regeln **nicht bestätigt**; in den USA seit 01.12.2023 keine Retouren mehr für Dropshipper [Dritte] | https://appscenic.com/vidaxl-us-return-policy-shifts-on-december-1st-2023 [Dritte] |
| Bildrechte | Vertragsbegriff „Product Imagery“ existiert, Nutzungsregeln **nicht bestätigt** | Dropshipping-AGB (Suchauszug) |
| Risiken | Shopify-App-Bewertungen überwiegend negativ (2,1 von 5); Qualitätsbeschwerden [Dritte]; fehlende öffentliche API-Doku | https://apps.shopify.com/vidaxl-dropshipping/reviews [Dritte] |

### 2.5 AliExpress (Open Platform / Dropshipping-API)

| Punkt | Angabe | Quelle |
|---|---|---|
| API | AliExpress Open Platform, Dropshipping-Methoden u. a. `aliexpress.ds.order.create`; Signatur der Anfragen mit App-Secret; Doku-Seite lädt nur per JavaScript, Inhalt **nicht direkt geprüft** | https://openservice.aliexpress.com/doc/api.htm [offiziell, nicht lesbar]; https://zuplo.com/blog/2024/10/02/aliexpress-api-guide [Dritte] |
| Zugang | Entwicklerkonto, App-Prüfung; Bestell-APIs mit gesonderter, strengerer Freigabe [Dritte] | wie oben |
| Feed | kein Feed, nur API | – |
| Tracking | **nicht bestätigt** (Methoden `aliexpress.trade.ds.order.get` laut SDK [Dritte]) | https://rubydoc.info/gems/aliexpress-ruby-sdk/1.0/AliexpressAPI/DsOrder [Dritte] |
| Gebühren | API-Gebühr **nicht bestätigt** | – |
| Lager EU | „Local+“-Kanal mit Lagern in Europa (ES, FR, PL genannt) [Dritte, Juni 2025] | https://fashionunited.com/news/business/aliexpress-strengthens-european-presence-with-local-warehouses/2025061666593 [Dritte] |
| Lieferzeiten | 7–15 Tage (Premium) bis 45 Tage (Standard) laut Händlerbund, Stand 24.11.2026 [Dritte] | https://www.haendlerbund.de/de/ratgeber/online-handel-business/4229-dropshipping-anbieter |
| Rückgaben / Bildrechte | je Verkäufer – **nicht bestätigt** | – |
| Risiken | Freigabe der Bestell-API unsicher; Verkäufer außerhalb der EU → GPSR-Verantwortlicher fehlt oft; Zoll/IOSS; lange Laufzeiten widersprechen der 30-Tage-Lieferfrist in den Rechtstexten (`docs/RECHTSTEXTE.md`) | – |

### 2.6 Italienische Anbieter

**BDroppy (Brandsdistribution / IDT S.p.A.)**

| Punkt | Angabe | Quelle |
|---|---|---|
| Angebot | Markenmode-Dropshipping, „over 100 fashion brands“, Versand in über 50 Länder, „Fast and reliable shipping from Italy“ | https://www.bdroppy.com/ [offiziell] |
| Feed | „Catalog export in xls, csv, xml, json formats“ | https://www.bdroppy.com/ [offiziell] |
| Bestellung | „Automatic order and catalog synchronization“; Integrationen Shopify, PrestaShop, WooCommerce, Ecwid, Wix, EKM | https://www.bdroppy.com/ [offiziell] |
| API | WordPress-Plugin nennt „setup of the API“; **öffentliche API-Doku nicht gefunden** | https://el.wordpress.org/plugins/bdroppy/ [Dritte] |
| Versand | „Ship all over Europe for only 6.90 €“ | https://www.bdroppy.com/ [offiziell] |
| Abo | Preise auf `/pricing` ohne Zahlen im abgerufenen Text; Shopify-App 99 USD/Monat, Wix ab 82,50 USD/Monat [Dritte] | https://www.bdroppy.com/pricing [offiziell, Preise nicht lesbar]; https://apps.shopify.com/bdroppy-fashion-dropshipping [Dritte] |
| Rückgaben | Hilfeartikel „How to ask for a return“ verlinkt, Inhalt **nicht bestätigt** | https://www.bdroppy.com/ |
| Risiken | Markenware: Bildrechte und Markennutzung (selektiver Vertrieb) vertraglich klären; Mode = hohe Retourenquote | – |

**Griffati (B2B Trade srl)**

| Punkt | Angabe | Quelle |
|---|---|---|
| Angebot | Italienischer B2B-Distributor, Markenmode „at factory prices“, direkte Beziehungen zu Marken/Lizenznehmern | https://www.bindcommerce.com/en/integrations/dropshipping/list/griffati [Dritte] |
| Kosten | bindCommerce-Tarif ab 79 €/Monat; Shopify-App „Sync2Fashion“ ab 90 USD/Monat | wie oben; https://apps.shopify.com/sync2fashion-1 [Dritte] |
| API / Feed / Lager / Rückgaben | **nicht bestätigt** (offizielle Seite lieferte HTTP 429) | – |

**MyShopCasa** (Bordolano, CR) – italienischer Dropshipping-Anbieter für Haushaltswaren laut Suchauszug eines
Fachportals; Feed, API, Konditionen **nicht bestätigt**.

Weitere Hinweise: Ein Stripe-Ratgeber nennt Brandsdistribution, Bazarissimo und Yakkyofy als italienische
Anbieter (https://stripe.com/resources/more/reliable-dropshipping-suppliers-italy [Dritte]); zu Bazarissimo
wurden keine verwertbaren Angaben gefunden. Yakkyofy ist ein italienisches Unternehmen, beschafft aber
überwiegend in China (nicht bestätigt). Der IT-Distributor Esprinet stellt laut einer Sellrapido-Präsentation
80.000 Artikel für Dropshipping-Händler bereit (https://wiki.sellrapido.com/hubfs/videoteca/presentazione-sellrapido-2026.pdf
[Dritte]); Zugang für kleine Händler **nicht bestätigt**.

### 2.7 Deutsche Anbieter

Für deutsche Großhändler mit Dropshipping wurden **keine öffentlich zugänglichen API-Dokumentationen oder
Preislisten** gefunden. Händlerbedingungen sind dort üblicherweise erst nach Gewerbenachweis sichtbar.

| Anbieter | Gefundene Angabe | Quelle | Status |
|---|---|---|---|
| zentrada | B2B-Großhandelsplattform; Lieferanten-Gebührenseite nennt Shop-System mit „EuroSync“ (8 Sprachen) und „TradeSafe“-Abwicklung | https://zentrada-supplier.webflow.com/eusupplierfees [offiziell, nur Lieferantenseite] | Händlerkonditionen nicht bestätigt |
| Deuba | Dropshipping mit CSV-Datenfeed (laut Ratgeber); Achtung: Awin-Programm von DeubaXXL ist Affiliate, kein Dropshipping | https://base.com/de-DE/blog/?p=19557 [Dritte], https://ui.awin.com/merchant-profile/19030 | nicht bestätigt |
| Kosatec (IT-Hardware, Sitz nicht geprüft) | keine öffentliche Dropshipping-Doku gefunden | – | nicht bestätigt |
| BrandsGateway, Buxtrade, Shirt-King | im Händlerbund-Ratgeber als deutsche Anbieter genannt (Mode-Marktplatz, Lebensmittel, Print on Demand); Schnittstellen nicht genannt | https://www.haendlerbund.de/de/ratgeber/online-handel-business/4229-dropshipping-anbieter (Stand 24.11.2026) [Dritte] | nicht bestätigt |

Pflichtenhinweis für Versand nach Deutschland: Verpackungen müssen im LUCID-Verpackungsregister registriert sein;
beim Dropshipping sollte der Händler die Registrierung des Lieferanten prüfen (Registerabruf per XML/API möglich):
https://www.verpackungsregister.org/verpackungsregister-lucid/anleitungen/registerabruf [offiziell].

### 2.8 Weitere europäische Anbieter

**Printful (Print on Demand)**

| Punkt | Angabe | Quelle |
|---|---|---|
| Modell | Druck auf Bestellung, Eigenmarke; „no upfront or monthly fees“ | https://www.printful.com/print-on-demand-germany [offiziell] |
| API | „you can use the Printful API to set up a custom integration“ | wie oben [offiziell] |
| EU-Produktion | Riga (LV) und Barcelona (ES) laut Hilfe-Center | https://help.printful.com/hc/en-us/articles/360014067239 [offiziell] |
| Achtung | Printful stellt **Lagerdienste** in LV, ES, UK, CA ein (Datum der Meldung nicht sichtbar); betrifft eingelagerte Ware, nicht unbedingt Druck auf Bestellung – **klären** | https://help.printful.com/hc/en-us/articles/21048694941340 [offiziell] |
| Steuern | Bei EU-Fertigung keine Zölle für EU-Empfänger; Printful berechnet MwSt., wenn keine USt-IdNr. hinterlegt | https://www.printful.com/print-on-demand-germany [offiziell] |
| Eignung | Technisch gut; Produktpreise je Artikel; Bildrechte liegen beim eigenen Design (Motivrechte selbst sichern) | – |

**Matterhorn (Polen, Mode-Großhandel)** – offizielle Seite lieferte HTTP 403; Angaben **nicht bestätigt**.

**Droppery** (europäische Marken-Lieferanten, Shopify-App ab 39 USD/Monat, 708 USD/Jahr für bis zu 2.500 SKUs)
– nur Shopify-Integration gefunden, für eigenen Shop **ungeeignet bzw. nicht bestätigt**
(https://apps.shopify.com/droppery?locale=it [Dritte]).

---

## 3. Empfehlung für den Start

Bewertungskriterien in dieser Reihenfolge: (1) dokumentierte Schnittstelle, die zum vorhandenen Adapter-Konzept
passt (`docs/ARCHITEKTUR.md`, `suppliers`), (2) EU-Lager und kurze Laufzeit (30-Tage-Höchstfrist,
Rechtstexte), (3) GPSR-Fähigkeit (EU-Hersteller oder EU-Verantwortlicher), (4) geringe Fixkosten vor dem ersten
Verkauf, (5) Rückgabe- und Bildrechte klärbar.

1. **Zuerst ohne Vertrag: Feed-Import (CSV/XML) + Bestellung per E-Mail/manuell** – bereits umgesetzt. Damit kann
   jeder Lieferant, der einen Feed liefert, ohne API-Entwicklung angebunden werden. Kein neuer Code nötig.
2. **BigBuy als erster API-Lieferant (Adapter, wenn Konto besteht).** Gründe: offiziell dokumentierte REST-API mit
   Sandbox, Bestell- **und** Tracking-API, CSV/XML-Feed, europäischer Händler mit Sitz in Spanien (Lagerort und
   Laufzeit nach Italien vorab bestätigen lassen; GPSR-Angaben
   eher verfügbar). Nachteil: Pack-Kosten nicht öffentlich – vor Abschluss schriftliches Angebot einholen.
   Hinweis: Adapter erst entwickeln, wenn der Auftraggeber ein Konto und einen Sandbox-Key hat (🔒 in
   `BUILD_STATUS.md`).
3. **CJdropshipping als zweite Option, nur EU-Lager (DE/PL).** Gründe: vollständig öffentliche API-Doku (Bestellung,
   Bezahlung aus Guthaben, Tracking, Webhooks), keine Grundgebühr. Einschränkung: Produkte nur übernehmen, wenn
   Lager in der EU und GPSR-Angaben (Hersteller/EU-Verantwortlicher, Warnhinweise) vorhanden sind; QPS-Limit 1/s im
   Feed-Abgleich beachten.
4. **Italienische Spezialisten (BDroppy, Griffati) erst bei Fokus auf Markenmode.** Kurze Wege (Versand aus
   Italien), aber Abo ab ca. 80–99 USD/Monat (Dritte), API-Doku nicht öffentlich, Marken-/Bildrechte zu klären.
5. **vidaXL nur nach Einsicht in die API-Doku.** Günstiges Abo (ca. 30 €/Monat, Dritte), aber manuelle Freigabe,
   Konto je Land, unklare Retourenregeln.
6. **Nicht für den Start:** Syncee (keine Anbindung eigener Shops), AliExpress (Freigabe der Bestell-API unsicher,
   Laufzeiten, GPSR/Zoll seit 01.07.2026 aufwendiger).

Vor jedem Vertrag schriftlich beim Lieferanten klären (Checkliste):

- Preise inkl. Versand nach Italien, Mindestbestellwert, Zahlungsweise, Rechnungsstellung (Sitz, USt-Behandlung).
- API-Doku, Sandbox, Rate-Limits; Feed-URL und Aktualisierungsintervall.
- Lagerort je Artikel, Laufzeit nach Italien und in die anderen Shop-Länder, Versanddienstleister.
- Rücksendeadresse, Fristen, wer die Rücksendekosten trägt, Defektabwicklung.
- Nutzungsrechte an Bildern und Texten (Lizenz, Dauer, Ende bei Vertragsende).
- GPSR-Daten je Artikel: Hersteller (Name, Post- und E-Mail-Adresse), EU-Verantwortlicher, Produkt-ID, Warnhinweise
  in Landessprache; CE-/Konformitätsunterlagen, wo nötig.
- Verpackungsregistrierung (LUCID für DE, CONAI für IT) und WEEE/RAEE bei Elektrogeräten.

---

## 4. Datenquellen für den Product Finder

### 4.1 Offizielle Schnittstellen

| Quelle | Offizielle API? | Kosten | Zugang / Bedingungen | Für NEXORA nutzbar? | Quelle (Abruf 02.12.2026) |
|---|---|---|---|---|---|
| **Google Trends** | Ja, aber **Alpha** (seit Juli 2025); 5-Jahres-Fenster, Aggregation Tag/Woche/Monat/Jahr, Länder und Regionen; Werte nicht auf 0–100 skaliert | Kosten nicht genannt | Nur per **Bewerbung**, priorisiert nach konkretem Anwendungsfall; keine allgemeine Verfügbarkeit gefunden | Nur nach Freischaltung; bis dahin „nicht verbunden“ | https://developers.google.com/search/apis/trends, https://developers.google.com/search/blog/2025/07/trends-api |
| **Google Merchant API – Marktberichte** | Ja: `best_sellers_product_cluster_view`, `best_sellers_brand_view` (Rang, Vorrang, `relative_demand`, `relative_demand_change`), `price_competitiveness_product_view` (Benchmark-Preis) | kostenlos (API) | Merchant-Center-Konto, „minimum eligibility requirements“ (nicht näher genannt); Daten gemäß Merchant-Center-Bedingungen | Ja, sobald Merchant-Center-Konto besteht und berechtigt ist | https://developers.google.com/merchant/api/guides/reports/understand-the-market |
| **Amazon Product Advertising API / Creators API** | PA-API 5 abgekündigt (Mai 2026), Ersatz Creators API | kostenlos | Nur für Amazon-Partner (Associates) mit **mind. 10 qualifizierten Verkäufen in 30 Tagen**; Zweck Affiliate-Werbung | **Nein** für Marktanalyse ohne Affiliate-Tätigkeit | https://affiliate-program.amazon.com/creatorsapi/docs/en-us/paapiv5-deprecation |
| **eBay Browse API** | Ja (Angebote suchen) | kostenlos | eBay-Konto + Developer-Konto + API-Lizenz; Produktion erfordert Sandbox-Prüfung und/oder Affiliate-Tracking; eingeschränkte Buy-APIs mit „Application Growth Check“ und Vertrag | Eingeschränkt, Zweck (Kaufanwendung) passt nicht zur Marktanalyse – **nicht empfohlen** | https://developer.ebay.com/api-docs/buy/static/buy-requirements.html |
| **eBay Marketplace Insights API** (verkaufte Artikel) | Ja, „Limited Release“ | – | Nur ausgewählte, von eBay freigegebene Partner; Lizenz definiert Markt-/Preis-/Absatzdaten als „Restricted APIs“ | **Nein** | https://developer.ebay.com/api-docs/buy/marketplace-insights/overview.html, https://developer.ebay.com/develop/apis/api-license-agreement |

### 4.2 Nicht zulässig

- **Scraping von Amazon**: Die Amazon Conditions of Use verbieten „data mining, robots, or similar data gathering
  and extraction tools“ (Fassung vom 30.05.2025, laut Auszug). Quelle: https://conductatlas.com/platform/amazon/amazon-conditions-of-use/provision/CA-P-018441/prohibition-on-data-mining-and-scraping-tools/
  [Dritte, gibt den AGB-Wortlaut wieder]; Original: amazon.it/amazon.com „Conditions of Use“.
- **Scraping von Google Trends** und Drittanbieter-„Trends-APIs“, die Google-Seiten auslesen: keine offizielle
  Grundlage; nicht verwenden.
- **Umgehung der eBay-Beschränkungen** (z. B. Auslesen verkaufter Artikel ohne Marketplace-Insights-Freigabe): Die
  API-Lizenz behandelt diese Daten ausdrücklich als beschränkt (Quelle s. o.). Das Scraping-Verbot in der
  eBay-Nutzervereinbarung wurde in dieser Recherche **nicht direkt geprüft**.
- Kostenpflichtige Datendienste (Jungle Scout, Helium 10, Similarweb usw.) – laut Auftrag ausgeschlossen.

### 4.3 Opportunity Score – was zulässig messbar ist

| Faktor | Messbar mit zulässigen Mitteln? | Datenquelle | Sonst |
|---|---|---|---|
| Einkaufspreis, Versandkosten, Marge / Deckungsbeitrag | **Ja** | Lieferantenfeed + eigene Preisregeln + Stripe-Gebühren (`KOSTEN-QUELLEN.md`) | – |
| Lagerbestand / Verfügbarkeit beim Lieferanten | **Ja** | Feed / Lieferanten-API | – |
| Lieferzeit / Lagerort (EU ja/nein) | **Ja**, wenn im Feed | Feed / API (z. B. CJ Storage-Modul) | sonst „unbekannt“ |
| GPSR-Vollständigkeit (Hersteller, EU-Verantwortlicher, Warnhinweise, Bild) | **Ja** (Pflichtfeld-Prüfung) | Feed | fehlende Felder = nicht verkaufsfähig |
| Eigene Nachfrage (Aufrufe, Warenkorb, Käufe, Retouren) | **Ja** | eigene Datenbank | – |
| Suchinteresse / Trend | **Nur mit Google-Trends-Alpha-Zugang** | Google Trends API | **„unbekannt“** |
| Marktnachfrage auf Google Shopping (Bestseller-Rang, Nachfragetrend) | **Nur mit Merchant-Center-Konto und Berechtigung** | Merchant API Best-Sellers | **„unbekannt“** |
| Wettbewerbspreis | **Teilweise**: nur für eigene Produkte im Merchant Center (Benchmark-Preis) | Merchant API Price Competitiveness | sonst **„unbekannt“** |
| Absatz / Verkaufsrang auf Amazon oder eBay | **Nein** | – | **„unbekannt“** |
| Anzahl Wettbewerber / Sättigung | **Nein** (kein zulässiger kostenloser Zugang gefunden) | – | **„unbekannt“** |
| Bewertungen / Rezensionen fremder Plattformen | **Nein** | – | **„unbekannt“**, keine Bewertungen erfinden |

Folgerung für Modul 04: Der Score stützt sich zum Start auf Lieferantendaten (Marge, Bestand, Lieferzeit,
GPSR-Vollständigkeit) und eigene Verkaufsdaten. Markt- und Trendfaktoren zeigen „nicht verbunden“ (fehlender
Zugang) bzw. „unbekannt“ (keine Daten) und gehen nicht als Schätzwert in den Score ein.
