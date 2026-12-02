# Betrieb

Was im laufenden Betrieb zu tun ist und wo man bei Störungen nachsieht. Pfade wie `/admin/orders` beziehen
sich auf die Verwaltung des Shops.

> Steuerliche Fristen und Pflichten in diesem Dokument sind als Merkhilfe gedacht und ersetzen keine
> Beratung. Welche Fristen für den eigenen Betrieb gelten, legt der Steuerberater (commercialista) fest.

## Was der Shop selbst erledigt

Die Automatisierung (Dienst `worker` bzw. in Variante A das Fenster mit `cron-schleife.ps1`) arbeitet eine
Warteschlange ab. Nach jeder Zahlung entstehen dort Aufträge:

| Auftrag | Bedeutung |
|---|---|
| `invoice.issue` | Rechnung bzw. Beleg erzeugen (PDF, FatturaPA-XML) |
| `invoice.credit_note` | Gutschrift nach einer Erstattung |
| `supplier.create_purchase_orders` | Lieferantenbestellungen aus der Kundenbestellung anlegen |
| `supplier.send_purchase_order` | Lieferantenbestellung übermitteln (E-Mail oder Schnittstelle) |
| `supplier.sync_feed` | Lieferanten-Feed abgleichen (Preise, Bestand, neue Artikel) |
| `supplier.poll_tracking` | Sendungsdaten abrufen (nur bei Lieferanten mit Schnittstelle) |
| `payments.sync_fee` | Stripe-Gebühr zur Zahlung nachtragen |
| `orders.cancel_unpaid` | unbezahlte Bestellung nach Fristablauf stornieren, Bestand freigeben |
| `email.send` | E-Mail versenden |
| `maintenance.cleanup` | einmal täglich abgelaufene technische Daten löschen (Sitzungen, Tokens, alte Warenkörbe) |

Schlägt ein Auftrag fehl, wird er mit wachsendem Abstand (30 Sekunden bis höchstens 6 Stunden) wiederholt.
Nach der letzten Wiederholung erhält er den Status `dead` und braucht einen Menschen.

**Steht die Automatisierung, passiert nach einer Zahlung nichts:** keine Rechnung, keine Mail, keine
Lieferantenbestellung. Die Aufträge gehen dabei nicht verloren; sie werden nachgeholt, sobald sie wieder läuft.

---

## Täglich

1. **Automatisierung** – `/admin/automation`: keine Aufträge im Status `dead`, keine alten Aufträge im
   Status `pending`. Fehlgeschlagene Aufträge ansehen, Ursache beheben, erneut anstoßen.
2. **Neue Bestellungen** – `/admin/orders`: bezahlte Bestellungen ohne Lieferantenbestellung oder mit
   ungewöhnlich langer Laufzeit prüfen.
3. **Lieferantenbestellungen** – `/admin/purchase-orders`:
   - Bei Übermittlung per E-Mail: prüfen, dass jede Bestellung versandt und vom Lieferanten bestätigt wurde.
   - Bei manueller Übermittlung: Bestellung als CSV herunterladen bzw. beim Lieferanten eingeben, dann als
     übermittelt kennzeichnen.
   - Einkaufspreise und Lieferantenrechnungen abgleichen.
4. **Sendungen** – Sendungsnummern, die der Lieferant meldet, zur Lieferantenbestellung erfassen (einzeln oder
   über den Sammelimport unter `/admin/purchase-orders`). Erst das setzt die Bestellung auf „versandt“ und
   verschickt die Versandmail an den Kunden.
5. **Postfach** – Kundenanfragen, Widerrufe, Rückläufer; **Stripe-Dashboard** – Zahlungsstreitigkeiten
   (Chargebacks haben kurze Antwortfristen), fehlgeschlagene Erstattungen.
6. **Erstattungen und Widerrufe** – in der Bestellung auslösen; die Gutschrift entsteht automatisch, sobald
   Stripe die Erstattung bestätigt.

## Wöchentlich

1. **Feeds** – `/admin/suppliers`: letzter erfolgreicher Abgleich je Lieferant; neue Artikel prüfen und
   aktivieren, weggefallene Artikel und starke Preisänderungen ansehen.
2. **Preise und Margen** – Verkaufspreise gegen aktuelle Einkaufspreise und Versandkosten prüfen.
3. **Mailprotokoll** – Einträge mit Status `failed` (Zustellung fehlgeschlagen) und `logged_only`
   (nicht verschickt, weil kein SMTP eingerichtet ist).
4. **Sicherung** – Liegt für jeden der letzten sieben Tage eine Datei vor? Ist sie plausibel groß?
   Liegt die Kopie außer Haus vor? (Variante A: Sicherung von Hand anlegen, siehe [INSTALLATION.md](INSTALLATION.md).)
5. **Audit-Log** – `/admin/audit-log`: unerwartete Anmeldungen, Rollenänderungen, Einstellungsänderungen.
6. **Datenschutzanfragen** – Auskunfts- und Löschersuchen von Kunden bearbeiten (Frist: ein Monat).

## Monatlich

1. **FatturaPA-Export und Upload** – `/admin/invoices`: die elektronischen Rechnungen des Zeitraums als
   ZIP exportieren und über den vom Steuerberater vorgegebenen Weg an das Sistema di Interscambio (SdI)
   übermitteln (Portal „Fatture e Corrispettivi“ oder Software des Beraters). **Der Shop übermittelt nicht
   selbst an das SdI.** Nach dem Upload die Rechnungen als exportiert kennzeichnen und das Ergebnis des SdI
   (angenommen/abgelehnt) eintragen; abgelehnte Rechnungen mit dem Berater korrigieren.
   - Die gesetzliche Übermittlungsfrist ist kurz (in der Regel wenige Tage nach dem Umsatz). Ob monatlich
     genügt oder wöchentlich/täglich exportiert werden muss, **mit dem Steuerberater festlegen** und den
     Rhythmus hier anpassen.
   - Das erzeugte XML wurde bisher nicht gegen das amtliche Schema geprüft. Die ersten Rechnungen vor dem
     Upload vom Berater bzw. mit dem Prüfwerkzeug des Portals prüfen lassen.
2. **Auswertungen** – `/admin/reports` und `/admin/finance`: Umsatz, Umsatzsteuer je Land, Journal;
   CSV-Exporte an den Steuerberater. Im Regime Forfettario: Stand zur Umsatzgrenze beobachten.
3. **Ausgaben** – `/admin/expenses`: Lieferantenrechnungen, Gebühren und sonstige Kosten nachtragen.
4. **Abgleich mit Stripe** – Auszahlungen im Stripe-Dashboard mit Umsätzen und Gebühren im Shop vergleichen.
5. **Imposta di bollo** – falls das Regime sie für Rechnungen verlangt: fällige Beträge mit dem Berater abstimmen.
6. **Aktualisierungen** – Betriebssystem, Docker-Images (`docker compose pull db caddy`, danach
   `docker compose up -d`) bzw. Node.js und PostgreSQL; Programmstand des Shops (siehe „Aktualisierung“ in
   [INSTALLATION.md](INSTALLATION.md)). Vorher sichern.
7. **Speicherplatz** – `df -h`; Größe des Sicherungsordners und der Docker-Volumes.

## Quartalsweise

1. **OSS-Meldung** (falls für den One-Stop-Shop registriert) – `/admin/reports`: OSS-Auswertung des Quartals
   als CSV exportieren; die Meldung im Portal der Agenzia delle Entrate abgeben und die Steuer zahlen –
   fällig bis zum Ende des Monats nach Quartalsende (30.04., 31.07., 31.10., 31.01.). Auch eine Nullmeldung
   ist abzugeben. Aufzeichnungen zehn Jahre aufbewahren.
   - Nicht für OSS registriert: den Stand der EU-weiten Fernverkäufe gegen die Schwelle von 10.000 € im Jahr
     prüfen (Auswertung in `/admin/reports`); bei Überschreiten sofort mit dem Berater sprechen.
2. **Steuersätze** – Die hinterlegte EU-Steuersatztabelle stammt aus dem Wissensstand der Entwicklung
   (Juni 2026) und wird nicht automatisch aktualisiert. Sätze der belieferten Länder gegen die amtliche
   Datenbank der EU-Kommission prüfen.
3. **Wiederherstellung üben** – eine aktuelle Sicherung auf einem zweiten Rechner einspielen und prüfen.
4. **Zugänge** – Benutzerliste `/admin/users` durchgehen: nicht mehr benötigte Konten sperren; 2FA bei allen
   aktiv; Passwort des SMTP-Postfachs und Stripe-Zugänge prüfen.
5. **Rechtstexte** – auf Änderungsbedarf prüfen lassen.
6. **Archiv** – Rechnungen (PDF und XML) und Auswertungen des Quartals außerhalb des Shops ablegen.

## Jährlich

- Nummernkreise und Jahreswechsel mit dem Steuerberater abstimmen.
- Jahresauswertungen exportieren (Forfettario-Übersicht bzw. Umsatzsteuer, Gewinnermittlung).
- Domain und Zertifikat (läuft mit Caddy automatisch), Serververtrag, Stripe-Kontodaten prüfen.

---

## Fehlersuche

### Wo stehen die Protokolle?

| Variante | Befehl |
|---|---|
| A | im Fenster des Shops und im Fenster der Cron-Schleife |
| B | `docker compose logs --tail 200 app` (ebenso `worker`, `migrate`, `caddy`, `db`); laufend: `docker compose logs -f app worker` |
| C | `journalctl -u shop-app -n 200`, `journalctl -u shop-worker -n 200`; laufend mit `-f` |

Worker und Shop schreiben je Ereignis eine Zeile im JSON-Format (`level`, `msg`, weitere Felder).

### Läuft der Shop?

```
node scripts/healthcheck.mjs                         (Variante A und C, auf dem Rechner selbst)
docker compose exec app node ops/healthcheck.mjs     (Variante B)
node scripts/healthcheck.mjs https://shop.example.com  (von außen)
```

`ok` = Shop läuft und erreicht die Datenbank. `nicht gesund: HTTP 503` = Shop läuft, Datenbank nicht
erreichbar. `ECONNREFUSED` = Shop läuft nicht.

### Aufträge (Jobs)

| Beobachtung | Vorgehen |
|---|---|
| Nichts wird abgearbeitet, alles bleibt `pending` | Automatisierung läuft nicht. A: Fenster mit `cron-schleife.ps1` offen? Meldet es Fehler? B: `docker compose ps worker`, `docker compose logs worker`. C: `systemctl status shop-worker`. |
| Cron-Schleife meldet 401 | `CRON_SECRET` in der `.env` wurde geändert, der Shop aber nicht neu gestartet. |
| Cron-Schleife meldet 503 | `CRON_SECRET` ist leer – dann ist der Endpunkt abgeschaltet. |
| Einzelne Aufträge `failed` | Wird von selbst wiederholt. Fehlermeldung in `/admin/automation` lesen. |
| Aufträge `dead` | Ursache beheben (Meldung lesen), dann in `/admin/automation` erneut anstoßen. Aufträge sind so gebaut, dass eine Wiederholung nichts doppelt erzeugt. |
| Auftrag hängt in `running` | Nach einem Absturz bleibt die Sperre bis zu 15 Minuten bestehen, danach wird der Auftrag neu aufgenommen. |
| Im Worker-Protokoll `schedule_failed` | Ein wiederkehrender Schritt (Feed-Abgleich, Stornierung, Aufräumen) ist gescheitert; die übrigen laufen weiter. Meldung nennt den Schritt. |

### E-Mail

| Beobachtung | Vorgehen |
|---|---|
| Status `logged_only` | `SMTP_HOST` ist leer – Mails werden absichtlich nur protokolliert. SMTP eintragen, neu starten. |
| Status `failed` | Fehlermeldung im Mailprotokoll: falsche Zugangsdaten, falscher Port, Absender (`SMTP_FROM`) vom Postfach nicht erlaubt. Port 465 = TLS von Beginn an; jeder andere Port (z. B. 587, 25) = STARTTLS. Im Produktivbetrieb verlangt der Shop auf diesen Ports STARTTLS – bietet der Mailserver es nicht an, scheitert der Versand. **Einzige Ausnahme:** `SMTP_HOST` ist exakt `localhost`, `127.0.0.1` oder `::1` (Relay auf demselben Rechner, Variante A/C); dann wird STARTTLS nur genutzt, wenn das Relay es anbietet, sonst läuft die Übergabe unverschlüsselt. In Variante B meint `localhost` den Shop-Container selbst; für ein Relay auf dem Host, in einem anderen Container oder im LAN gilt die Ausnahme nicht. Siehe [SICHERHEIT.md](SICHERHEIT.md), Abschnitte 1 und 3. |
| Status `sent`, aber Kunde erhält nichts | Spamordner; SPF, DKIM und DMARC der Absenderdomain beim Mailanbieter prüfen. |
| Mail bleibt `queued` | Der Auftrag `email.send` wurde noch nicht abgearbeitet – siehe „Aufträge“. |
| Nach Änderung der SMTP-Daten keine Wirkung | Shop **und** Worker neu starten. |

### Webhook (Stripe)

Siehe Tabelle „Fehlersuche“ in [STRIPE.md](STRIPE.md). Kurz: Im Stripe-Dashboard unter „Webhooks“ zeigt jede
Zustellung den Antwortcode des Shops. 400 = Signaturgeheimnis falsch, 500 = Fehler im Shop (Protokoll),
keine Zustellung = Adresse falsch oder Shop von außen nicht erreichbar.

### Datenbank

| Beobachtung | Vorgehen |
|---|---|
| Healthcheck 503 | B: `docker compose ps db`, `docker compose logs db`; Plattenplatz prüfen. C: `systemctl status postgresql`. |
| Protokoll (`journalctl -u shop-worker`, `docker compose logs migrate worker`, Ausgabe von `npm run setup`) zeigt `APP_SECRET fehlt oder ist kuerzer als 32 Zeichen` | `APP_SECRET` in der `.env` setzen (siehe Installation). Im Produktivmodus beenden sich Worker und Einrichtung (`setup`/`migrate`) damit sofort; in Variante B bleiben deshalb auch `app` und `worker` gestoppt (`docker compose ps`). Auch der Shop bricht beim Start ab (`src/instrumentation.ts`) – mit derselben Meldung im Shop-Protokoll (`journalctl -u shop-app`, `docker compose logs app`). |
| Variante A: Daten wirken beschädigt, Start scheitert | Vermutlich hatten zwei Programme gleichzeitig Zugriff auf `.data`. Alles beenden, letzte Sicherung einspielen. |
| `migrate` endet mit Fehler | Protokoll sichern, **nicht** von Hand in der Datenbank ändern, Sicherung bereithalten, Fehler melden. `app` und `worker` starten in Variante B absichtlich nicht, solange die Migration scheitert. |

### Anmeldung

| Beobachtung | Vorgehen |
|---|---|
| Konto gesperrt | Nach 8 Fehlversuchen 15 Minuten gesperrt; danach erneut versuchen. |
| 2FA-Gerät verloren | Variante A/C: `admin:create` mit `--reset-2fa`; Variante B: `docker compose run --rm app node ops/create-admin.mjs --reset-2fa`. Setzt auch das Passwort neu und beendet alle Sitzungen des Kontos. |
| Anmeldung „klappt“, aber man ist sofort wieder abgemeldet | Aufruf über `http://` oder über eine andere Adresse als `APP_URL`. Im Produktivbetrieb funktioniert die Anmeldung nur über HTTPS (Ausnahme `http://localhost`). |
| Formulare melden einen Herkunftsfehler | `APP_URL` stimmt nicht exakt mit der Adresse im Browser überein, oder hinter einem Proxy fehlt `TRUST_PROXY=true`. |
| „Zu viele Anfragen“ bei allen Besuchern gleichzeitig | Hinter einem Proxy ohne `TRUST_PROXY=true` teilen sich alle Besucher einen Zähler. |

### Dienste neu starten

| Variante | Befehl |
|---|---|
| A | Strg+C im Shop-Fenster, `npm start`; Cron-Fenster ebenso |
| B | `docker compose restart app worker` (nach Änderung der `.env`: `docker compose up -d`) |
| C | `systemctl restart shop-app shop-worker` |
