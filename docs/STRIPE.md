# Stripe einrichten

Der Shop nutzt **Stripe Checkout**: Der Kunde wird zur Zahlung auf die Seite von Stripe weitergeleitet.
Kartendaten erreichen den eigenen Server nie. Stripe meldet das Ergebnis über einen **Webhook** an den Shop
zurück – erst diese Meldung setzt eine Bestellung auf „bezahlt“.

> **Live-Schaltung löst echte Abbuchungen aus und erfolgt ausschließlich durch den Betreiber.**
> Im Auslieferungszustand ist der Shop auf den Testmodus beschränkt. Niemand außer dem Betreiber schaltet
> auf Live um; der Weg dorthin steht in Abschnitt 4 und erfordert eine bewusste, zusätzliche Bestätigung.

Stand der Prüfung: Die Zahlungslogik ist durch automatische Tests mit einem nachgebildeten Stripe abgedeckt.
**Gegen das echte Stripe (auch im Testmodus) wurde bisher nichts ausgeführt.** Abschnitt 2 ist deshalb nicht
nur Einrichtung, sondern der erste echte Test.

---

## 1. Testmodus einrichten

### 1.1 Testschlüssel

1. Im Stripe-Dashboard anmelden und oben den **Testmodus** (bzw. die Sandbox) einschalten.
2. Unter „Entwickler → API-Schlüssel“ den **Geheimschlüssel** kopieren. Er beginnt mit `sk_test_`.
   (Ein eingeschränkter Schlüssel `rk_test_` wird ebenfalls akzeptiert.)
3. In die `.env` eintragen:

```
STRIPE_SECRET_KEY=sk_test_...
STRIPE_LIVE_MODE_CONFIRMED=false
```

Der veröffentlichbare Schlüssel (`pk_…`) wird nicht gebraucht.

### 1.2 Webhook lokal (Variante A) mit der Stripe CLI

Stripe kann einen Rechner zu Hause nicht direkt erreichen. Die Stripe CLI leitet die Meldungen weiter.

1. Stripe CLI installieren (Anleitung auf der Stripe-Website) und einmal anmelden: `stripe login`
2. In einem eigenen Fenster starten und offen lassen:

```
stripe listen --forward-to localhost:3000/api/stripe/webhook
```

3. Die CLI zeigt ein Signaturgeheimnis an, das mit `whsec_` beginnt. In die `.env` eintragen:

```
STRIPE_WEBHOOK_SECRET=whsec_...
```

4. Shop neu starten (Strg+C, dann `npm start`), damit er die neuen Werte liest.

Für einen lokalen Test laufen also drei Fenster: Shop, `deploy\windows\cron-schleife.ps1`, `stripe listen`.

### 1.3 Webhook auf dem Server (Variante B und C)

1. Im Stripe-Dashboard (Testmodus) unter „Entwickler → Webhooks“ einen Endpunkt anlegen:
   `https://<SHOP_DOMAIN>/api/stripe/webhook`
2. Genau diese Ereignisse abonnieren (das sind alle, die der Shop auswertet – abgelesen aus
   `src/server/payments/index.ts`, Funktion `dispatchEvent`):

| Ereignis | Wirkung im Shop |
|---|---|
| `checkout.session.completed` | Bestellung wird bezahlt (bei sofortigen Zahlarten) |
| `checkout.session.async_payment_succeeded` | Bestellung wird bezahlt (bei verzögerten Zahlarten) |
| `checkout.session.async_payment_failed` | Zahlung fehlgeschlagen, Bestellung wird storniert |
| `checkout.session.expired` | Zahlungsseite abgelaufen, Bestellung wird storniert, Bestand freigegeben |
| `charge.refunded` | Erstattung wird abgeglichen, Gutschrift entsteht |
| `refund.created` | Erstattung wird abgeglichen |
| `refund.updated` | Erstattung wird abgeglichen |
| `refund.failed` | fehlgeschlagene Erstattung, Hinweis an den Administrator |
| `charge.refund.updated` | Erstattung wird abgeglichen |
| `charge.dispute.created` | Zahlungsstreit (Chargeback), Hinweis an den Administrator |

3. Das Signaturgeheimnis des Endpunkts (`whsec_…`) als `STRIPE_WEBHOOK_SECRET` in die `.env` eintragen.
4. Neu starten: `docker compose up -d` (Variante B) bzw. `systemctl restart shop-app shop-worker` (Variante C).

Andere Ereignisse nimmt der Shop an und ignoriert sie; es schadet nicht, wenn Stripe mehr schickt.

### 1.4 Zahlungsarten

Welche Zahlungsarten auf der Stripe-Seite erscheinen, wird im Stripe-Dashboard festgelegt
(„Einstellungen → Zahlungsmethoden“), getrennt für Test- und Live-Modus.

---

## 2. Im Testmodus durchspielen

### Testkarten

Beliebiges Ablaufdatum in der Zukunft, beliebige Prüfziffer, beliebiger Name.

| Karte | Verhalten |
|---|---|
| `4242 4242 4242 4242` | Zahlung erfolgreich |
| `4000 0025 0000 3155` | verlangt 3D-Secure-Bestätigung, danach erfolgreich |
| `4000 0000 0000 9995` | abgelehnt (nicht gedeckt) |
| `4000 0000 0000 0002` | abgelehnt (allgemein) |

Das sind die von Stripe veröffentlichten Testnummern; sie funktionieren nur im Testmodus. Weitere stehen
in der Stripe-Dokumentation unter „Testing“.

### Durchlauf

Jeden Schritt ausführen und das Ergebnis in der Verwaltung ansehen:

1. [ ] **Erfolgreiche Bestellung** mit `4242…`: Nach der Rückkehr zeigt der Shop die Bestellung als bezahlt.
       In der Verwaltung: Bestellung „bezahlt“, Rechnung erzeugt (`/admin/invoices`), Lieferantenbestellung
       angelegt (`/admin/purchase-orders`), Bestätigungsmail im Postfach bzw. im Mailprotokoll.
2. [ ] **3D Secure** mit `4000 0025 0000 3155`.
3. [ ] **Abgelehnte Karte** mit `4000 0000 0000 9995`: Bestellung bleibt unbezahlt, kein Beleg entsteht.
4. [ ] **Abbruch**: Auf der Stripe-Seite „zurück“ wählen – der Shop zeigt wieder die Kasse; es entsteht kein Beleg.
5. [ ] **Unbezahlt liegen lassen**: Bestellung beginnen, nicht zahlen. Nach Ablauf der Frist (Einstellung
       „unbezahlte Bestellungen“, Standard 120 Minuten) wird sie storniert und der Bestand freigegeben.
6. [ ] **Lieferung in ein anderes EU-Land**: Steuer und Rechnungstext stimmen mit dem gewählten Regime überein.
7. [ ] **Vollständige Erstattung** aus der Bestellung in der Verwaltung: Gutschrift entsteht, Erstattungsmail geht raus,
       die Erstattung erscheint im Stripe-Dashboard.
8. [ ] **Teilerstattung**: Betrag und Gutschrift stimmen.
9. [ ] **Versand melden**: Sendungsnummer zur Lieferantenbestellung erfassen – Bestellung „versandt“, Versandmail.
10. [ ] Im Stripe-Dashboard unter „Webhooks“ (bzw. im Fenster von `stripe listen`) sind alle Zustellungen
        mit Status 200 beantwortet.

---

## 3. Prüfliste vor Live

Erst wenn **alle** Punkte erfüllt sind:

- [ ] Abschnitt 2 vollständig durchgespielt, **einschließlich Erstattung**, auf dem Server, auf dem der Shop später läuft.
- [ ] Der Shop läuft unter HTTPS auf der endgültigen Domain; `APP_URL` stimmt exakt.
- [ ] Prüfliste des ersten Laufs aus [INSTALLATION.md](INSTALLATION.md) abgehakt.
- [ ] **Firmendaten vollständig** (`/admin/settings`): Name, Anschrift, Partita IVA, Codice Fiscale, PEC, Kontakt.
- [ ] **Steuerregime** mit dem Steuerberater abgestimmt; Beispielrechnung und FatturaPA-XML von ihm geprüft.
- [ ] **Rechtstexte geprüft** (Impressum, AGB, Widerruf, Datenschutz, Versand und Zahlung) – in allen
      angebotenen Sprachen, durch eine fachkundige Person.
- [ ] Versandtarife und Lieferländer stimmen; Preise aller aktiven Produkte geprüft.
- [ ] Mailversand funktioniert (SMTP eingerichtet, Testmails kommen an und landen nicht im Spam).
- [ ] Datensicherung läuft automatisch; Wiederherstellung einmal geübt.
- [ ] 2FA für alle Verwaltungskonten aktiv.
- [ ] Stripe-Konto vollständig verifiziert (Stripe verlangt Unternehmens- und Bankdaten), Auszahlungskonto hinterlegt,
      Firmenname und Abrechnungstext für die Kartenabrechnung gesetzt.
- [ ] Testdaten bereinigt: Testbestellungen sind als solche erkennbar bzw. der Produktivbetrieb startet mit
      einer frischen Datenbank. **Wichtig für die Buchhaltung:** Testrechnungen verbrauchen Rechnungsnummern.
      Am saubersten ist es, die Tests auf einer eigenen Installation zu machen und den Produktivbetrieb mit
      leerer Datenbank zu beginnen.

---

## 4. Umschalten auf Live

Eine bewusste Handlung des Betreibers in drei Teilen. Fehlt einer, bleibt der Shop sicher im Zustand
„Zahlung nicht eingerichtet“.

1. Im Stripe-Dashboard den **Live-Modus** wählen und dort
   - den Live-Geheimschlüssel (`sk_live_…`) kopieren,
   - einen **eigenen Live-Webhook** für `https://<SHOP_DOMAIN>/api/stripe/webhook` mit denselben Ereignissen
     wie in 1.3 anlegen und dessen Signaturgeheimnis kopieren. (Der Test-Webhook und sein Geheimnis gelten
     im Live-Modus nicht.)
2. In der `.env` **alle drei** Zeilen setzen:

```
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...   (das des LIVE-Webhooks)
STRIPE_LIVE_MODE_CONFIRMED=true
```

3. Neu starten (`docker compose up -d` bzw. `systemctl restart shop-app shop-worker`).

### Der Live-Riegel

`STRIPE_LIVE_MODE_CONFIRMED=true` ist die ausdrückliche Bestätigung des Betreibers. **Ohne sie verweigert die
Anwendung Live-Schlüssel:** Ist ein `sk_live_`-Schlüssel eingetragen, die Bestätigung aber nicht exakt `true`,
wird kein einziger Aufruf an Stripe gesendet; die Kasse meldet, dass die Zahlung nicht eingerichtet ist
(`src/server/payments/client.ts`, Funktion `getStripe`). Der Riegel wird bei jedem Aufruf neu geprüft.
Zusätzlich verwirft der Shop Webhook-Meldungen, deren Modus (Test/Live) nicht zum eingetragenen Schlüssel passt.

### Nach dem Umschalten

- Eine **echte** Bestellung mit kleinem Betrag und eigener Karte aufgeben, Ablauf prüfen, anschließend
  aus der Verwaltung erstatten. Das ist eine echte Abbuchung; die Stripe-Gebühr wird nicht zurückerstattet.
- Im Stripe-Dashboard prüfen, dass der Live-Webhook mit 200 beantwortet wird.

### Zurück in den Testmodus

Testschlüssel und Test-Webhook-Geheimnis eintragen, `STRIPE_LIVE_MODE_CONFIRMED=false`, neu starten.
Offene Live-Zahlungen und -Erstattungen werden dann nicht mehr abgeglichen, bis wieder umgeschaltet wird.

---

## 5. Fehlersuche

| Beobachtung | Ursache und Abhilfe |
|---|---|
| Kasse meldet, Zahlung sei nicht eingerichtet | `STRIPE_SECRET_KEY` fehlt, hat ein falsches Format oder ist ein Live-Schlüssel ohne Bestätigung. |
| Bezahlt, aber Bestellung bleibt „offen“ | Der Webhook kommt nicht an. Stripe-Dashboard → Webhooks → Zustellungen ansehen. Lokal: Läuft `stripe listen`? |
| Stripe zeigt Antwort 400 `invalid_signature` | `STRIPE_WEBHOOK_SECRET` passt nicht zum Endpunkt (Test/Live verwechselt, oder das Geheimnis der CLI statt des Dashboards). Nach Änderung neu starten. |
| Stripe zeigt Antwort 500 | Verarbeitung fehlgeschlagen; Ursache im Protokoll des Shops (`[stripe-webhook]`). Stripe stellt automatisch erneut zu. |
| Bestellung ist bezahlt, aber keine Mail/Rechnung | Die Automatisierung läuft nicht (Worker bzw. Cron-Fenster) – siehe [BETRIEB.md](BETRIEB.md). |
| Meldung über abweichenden Zahlbetrag | Der Shop hat den gezahlten Betrag mit der Bestellung verglichen und eine Abweichung gefunden; Bestellung im Stripe-Dashboard und in der Verwaltung von Hand prüfen. |

Stripe stellt fehlgeschlagene Meldungen über mehrere Tage erneut zu. Doppelte Zustellungen sind unschädlich:
Jede Meldung wird anhand ihrer Kennung nur einmal verarbeitet.
