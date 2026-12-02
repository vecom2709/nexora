# Rechtstexte

Impressum, AGB, Widerrufsbelehrung, Datenschutzerklärung und „Versand und Zahlung“ des Shops
(`/legal/imprint`, `/legal/terms`, `/legal/withdrawal`, `/legal/privacy`, `/legal/shipping-payment`, jeweils in it, de, en, fr, es).

## Was diese Texte sind – und was nicht

Die Texte sind eine fachlich sorgfältig erstellte **Vorlage** für einen italienischen Online-Händler mit EU-weitem
Verkauf an Verbraucher. Sie sind **keine Rechtsberatung** und wurden von keinem Anwalt geprüft.

**Vor dem Livegang müssen sie von einem Anwalt (Verbraucher- und Datenschutzrecht) und – für die Steuerhinweise –
vom Commercialista geprüft und freigegeben werden.** Das gilt für alle fünf Sprachfassungen: Die Übersetzungen
(it, en, fr, es) stammen nicht von vereidigten Übersetzern und wurden nicht von Muttersprachlern gegengelesen.
Die Widerrufsbelehrung folgt in jeder Sprache dem Wortlaut der Muster-Belehrung (Anhang I Teil A und B der
Richtlinie 2011/83/EU), ist aber an das Geschäftsmodell angepasst und nicht zeichengenau mit dem Amtsblatt abgeglichen.

Zugrunde gelegt wurden: Codice del Consumo (D.Lgs. 206/2005, Art. 49 ff., 52–59, 61, 66-bis, 128 ff., 141 ff.),
D.Lgs. 70/2003 (Art. 7), DSGVO (EU) 2016/679 und D.Lgs. 196/2003, Richtlinie 2011/83/EU, Rom-I-Verordnung (Art. 6),
Art. 2220 Codice Civile. Rechtsstand: Wissensstand des Modells (Mitte 2026), nicht gegen aktuelle Gesetzesdatenbanken
abgeglichen. Die EU-OS-Plattform wurde zum 20.07.2025 eingestellt (Verordnung (EU) 2024/3228); die Texte setzen
deshalb keinen OS-Link und weisen nur auf die Einstellung hin.

## Wie die Texte entstehen

- Wortlaut: `messages/<locale>/legal.json`. Aufbau und Varianten (welcher Absatz bei welchem Steuerregime usw.):
  `src/components/shop/legal/documents.ts`. Daten aus Einstellungen und Datenbank: `facts.ts`.
- Firma, Anschrift, Partita IVA, Codice Fiscale, REA, PEC, E-Mail, Telefon, Widerrufsfrist, Lieferländer, Steuerregime
  und Versandtarife kommen aus den Einstellungen bzw. der Tabelle `shipping_rates`. Fehlt eine Angabe, wird sie
  weggelassen – es gibt keine Platzhalter.
- `getLegalCompleteness(settings)` (`completeness.ts`) liefert die fehlenden oder formal unplausiblen Pflichtangaben
  für die Verwaltung. Eine leere Liste heißt nur „alle Felder gefüllt“, **nicht** „rechtlich geprüft“.
- Stand-Datum: `LEGAL_TEXT_DATE` in `facts.ts`. Bei jeder inhaltlichen Änderung der Texte von Hand anpassen.

## Stellen, die vom konkreten Geschäftsmodell abhängen

Diese Punkte sind Annahmen. Jeder muss vor dem Livegang bestätigt oder angepasst werden.

1. **Rücksendekosten** – Annahme: Der Verbraucher trägt die unmittelbaren Kosten der Rücksendung. Festgelegt als
   Konstante `RETURN_COST_POLICY` in `facts.ts` (`"consumer"` / `"seller"`), weil das Einstellungsschema dafür kein
   Feld hat. Bei sperriger Ware, die nicht normal per Post zurückgesandt werden kann, verlangt das Gesetz zusätzlich
   eine Angabe der voraussichtlichen Kosten – das ist nicht vorgesehen.
2. **Rücksendeanschrift** – Der Text nennt die Firmenanschrift, „sofern wir keine andere Rücksendeanschrift (etwa
   das Lager des Lieferanten) mitteilen“. Wohin Rücksendungen tatsächlich gehen, hängt vom Lieferanten ab und ist offen.
3. **Ausnahmen vom Widerrufsrecht** – Aufgelistet sind die für Warenhandel typischen Fälle aus Art. 59. Welche davon
   das Sortiment betreffen, ist offen; der Satz „wir weisen vor der Bestellung darauf hin“ setzt voraus, dass
   betroffene Artikel im Shop entsprechend gekennzeichnet werden (dafür gibt es noch kein Produktmerkmal).
   Digitale Inhalte und Dienstleistungen sind nicht abgedeckt.
4. **Steuerregime und Preisangaben** – Die Hinweise für Forfettario/Ordinario, OSS-Registrierung und die
   10.000-€-Schwelle folgen den Einstellungen. Ob die Formulierungen (insbesondere Forfettario bei Verkäufen in andere
   Mitgliedstaaten und der Reverse-Charge-Hinweis für B2B) zur tatsächlichen steuerlichen Behandlung passen, muss der
   Commercialista bestätigen.
5. **Vertragsschluss** – Annahme: Der Vertrag kommt mit der Bestellbestätigung per E-Mail nach erfolgreicher Zahlung
   zustande; unbezahlte Bestellungen verfallen nach `shop.unpaidOrderTimeoutMinutes`. Das entspricht dem Ablauf im Code.
6. **Zahlungsarten** – Genannt werden Karten und „weitere Zahlungsarten laut Zahlungsseite“. Welche Methoden im
   Stripe-Konto aktiv sind, weiß der Shop nicht; bei Methoden mit eigenen Informationspflichten (z. B. Ratenkauf,
   Kauf auf Rechnung) sind Ergänzungen nötig.
7. **Lieferung / Dropshipping** – Annahme: Versand direkt vom Lieferanten, Teillieferungen ohne Mehrkosten,
   30-Tage-Höchstfrist nach Art. 61. Sitzt ein Lieferant oder dessen Lager **außerhalb der EU**, stimmen weder der
   Hinweis „kein Zoll innerhalb der EU“ noch die Angaben zur Drittlandübermittlung in der Datenschutzerklärung
   ohne Anpassung (Einfuhrabgaben, IOSS, Art. 44 ff. DSGVO).
8. **Streitbeilegung (ADR)** – Annahme: keine Vorabverpflichtung zur Teilnahme an einem bestimmten ADR-Verfahren.
   Tritt der Händler einer Stelle bei, muss sie mit Namen und Website genannt werden (Freitextfeld
   `legal.extraImprint` oder Textänderung).
9. **Gewährleistung und Haftung** – Zwei Jahre gesetzliche Gewährleistung für Verbraucher, 26 Monate Verjährung,
   Regelung für Unternehmer nach Art. 1490 ff. Codice Civile. Die Haftungsklausel ist zurückhaltend formuliert;
   ihre Wirksamkeit gegenüber Verbrauchern in anderen Mitgliedstaaten ist zu prüfen. Klauseln, die als
   „clausole vessatorie“ gelten könnten (Art. 33 ff. Codice del Consumo, Art. 1341 Codice Civile im B2B-Verkehr),
   brauchen anwaltliche Prüfung.
10. **Datenschutz – Empfänger** – Hosting-Anbieter, SMTP-Dienst, Lieferanten und Paketdienste sind nur als Kategorie
    genannt, weil sie noch nicht feststehen. Ob Auftragsverarbeitungsverträge bestehen, wo die Anbieter sitzen und ob
    Drittlandübermittlungen stattfinden, muss ergänzt werden. Die Angaben zu Stripe (Stripe Payments Europe, Ltd.,
    Dublin; Übermittlung in die USA) beruhen auf öffentlich bekannten Angaben und sind am Vertrag mit Stripe zu prüfen.
11. **Datenschutz – Verantwortlicher** – Kein Datenschutzbeauftragter genannt (Annahme: nicht bestellt, nicht
    erforderlich). Kein Verzeichnis der Verarbeitungstätigkeiten – das ist intern zu führen.
12. **Cookies** – Die Tabelle beschreibt den Stand des Codes: `cart`, Sitzungs-Cookie, `NEXT_LOCALE`, `theme` und der
    localStorage-Eintrag des Cookie-Hinweises; kein Tracking. Die Verwaltung (`/admin`) setzt ein eigenes
    Sitzungs-Cookie mit kürzerer Laufzeit, das Kunden nicht betrifft. Kommt ein Analyse- oder Marketingdienst hinzu,
    braucht der Shop eine Einwilligungsabfrage und neue Texte.
13. **Speicherfristen** – Zehn Jahre für Buchungsbelege (Art. 2220 c.c.); die übrigen Fristen (Warenkorb 30 Tage,
    Sitzung 30/180 Tage, Zugriffszähler rund ein Tag) sind aus dem Code übernommen und müssen bei Änderungen dort
    nachgezogen werden – es gibt dafür keinen automatischen Abgleich.
14. **Werbe-E-Mails** – Der Text sagt: nur mit ausdrücklicher Einwilligung, widerrufbar im Kundenkonto. Ein
    Newsletter-Versand ist im Shop nicht eingebaut; wird er ergänzt, sind Text und Einwilligungsnachweis zu prüfen.
15. **Sondergebiete** – Für Kanaren, Ceuta, Melilla, Livigno, Åland usw. verweist der Text auf Rückfrage. Der Shop
    selbst schließt diese Gebiete technisch nicht aus.
16. **Impressum** – Je nach Rechtsform fehlen Pflichtangaben, für die es kein Einstellungsfeld gibt (bei
    Kapitalgesellschaften u. a. Stammkapital und Alleingesellschafter-Hinweis, Art. 2250 Codice Civile; bei
    zulassungspflichtigen Tätigkeiten Aufsichtsbehörde und Berufsangaben). Bis es Felder gibt: `legal.extraImprint`.

## Offene technische Punkte

- Der Name des localStorage-Eintrags (`cookie-notice-dismissed`) und der Cookie-Name `NEXT_LOCALE` stehen als
  Zeichenkette in `legal-page.tsx`, weil die zuständigen Dateien sie nicht exportieren.
- Die Texte werden bei jeder Anfrage aus den aktuellen Einstellungen erzeugt. Es gibt **keine Versionierung**: Welche
  Fassung der AGB ein Kunde bei seiner Bestellung bestätigt hat, ist nur über den Zeitpunkt der Bestätigung und die
  Versionsgeschichte des Quellcodes nachvollziehbar.
