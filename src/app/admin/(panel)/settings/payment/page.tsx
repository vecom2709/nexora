import type { Metadata } from "next";
import { countryLabel } from "@/components/admin/finance/format";
import { pageSettingsAccess } from "@/components/admin/finance/page-guard";
import { HelpDetails, Section } from "@/components/admin/finance/parts";
import { STRIPE_WEBHOOK_EVENTS, STRIPE_WEBHOOK_PATH } from "@/components/admin/finance/settings-labels";
import { SettingsDenied, SettingsHeader } from "@/components/admin/setup/settings-nav";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { DataList } from "@/components/ui/data-display";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { env } from "@/lib/env";
import { cn } from "@/lib/ui/cn";
import { getStripeStatus, type StripeStatus } from "@/server/payments";

export const metadata: Metadata = { title: "Einstellungen – Zahlung" };
export const dynamic = "force-dynamic";

const MODE: Record<StripeStatus["mode"], { label: string; text: string; className: string }> = {
  test: {
    label: "TESTMODUS",
    text: "Es werden keine echten Zahlungen abgewickelt. Bezahlt wird mit den Testkarten von Stripe.",
    className: "border-info/40 bg-info-soft text-info",
  },
  live: {
    label: "LIVE-MODUS",
    text: "Der Shop wickelt echte Zahlungen ab. Jede Bestellung belastet das Zahlungsmittel des Kunden.",
    className: "border-danger/50 bg-danger-soft text-danger",
  },
  unconfigured: {
    label: "NICHT EINGERICHTET",
    text: "Es können keine Zahlungen angenommen werden – die Kasse ist gesperrt.",
    className: "border-warning/40 bg-warning-soft text-warning",
  },
};

const KEY_KIND: Record<StripeStatus["keyKind"], string> = {
  none: "Kein Schlüssel hinterlegt",
  test: "Testschlüssel (sk_test_… / rk_test_…)",
  live: "Live-Schlüssel (sk_live_… / rk_live_…)",
  invalid: "Unbekanntes Format – kein gültiger Stripe-Schlüssel",
};

function YesNo({ value, yes = "Ja", no = "Nein" }: { value: boolean; yes?: string; no?: string }) {
  return <Badge tone={value ? "success" : "warning"}>{value ? yes : no}</Badge>;
}

export default async function PaymentSettingsPage() {
  const { canWrite } = await pageSettingsAccess();
  if (!canWrite) return <SettingsDenied active="payment" title="Zahlung" />;

  let status: StripeStatus | null = null;
  try {
    status = await getStripeStatus();
  } catch (error) {
    console.error("[settings] Stripe-Status konnte nicht ermittelt werden:", error);
  }
  const e = env();
  const appUrl = e.APP_URL.replace(/\/+$/, "");
  const webhookUrl = `${appUrl}${STRIPE_WEBHOOK_PATH}`;
  const localUrl = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(appUrl);
  const insecureUrl = appUrl.startsWith("http://") && !localUrl;

  return (
    <>
      <SettingsHeader active="payment" title="Zahlung" description="Status der Stripe-Anbindung. Diese Seite zeigt nur an – Schlüssel werden hier weder eingegeben noch angezeigt." />

      {status === null ? (
        <Alert tone="danger" title="Der Stripe-Status konnte nicht ermittelt werden">
          Bitte prüfen Sie die Konfiguration in der Datei <code className="font-mono text-xs">.env</code> und das Serverprotokoll.
        </Alert>
      ) : (
        <div className="flex flex-col gap-8">
          <section aria-labelledby="stripe-mode-title" className={cn("flex flex-col gap-2 rounded-xl border-2 p-6", MODE[status.mode].className)}>
            <h2 id="stripe-mode-title" className="text-sm font-semibold tracking-wide uppercase">
              Stripe-Modus
            </h2>
            <p className="text-3xl leading-tight font-bold tracking-tight sm:text-4xl">{MODE[status.mode].label}</p>
            <p className="max-w-prose-wide text-sm text-foreground">{MODE[status.mode].text}</p>
          </section>

          {status.mode === "live" ? (
            <Alert tone="danger" title="Achtung: Live-Modus – es fließt echtes Geld">
              Testbestellungen in diesem Modus sind echte Käufe mit echten Abbuchungen und Gebühren. Prüfen Sie vor jeder Änderung an Preisen,
              Steuern oder Versand, dass Rechtstexte, Steuersätze und Unternehmensdaten vollständig sind. Erstattungen lösen echte Rückzahlungen aus.
            </Alert>
          ) : null}
          {status.liveKeyBlocked ? (
            <Alert tone="danger" title="Ein Live-Schlüssel ist hinterlegt, aber nicht freigegeben">
              Zum Schutz vor versehentlichen Abbuchungen nimmt der Shop mit einem Live-Schlüssel erst Zahlungen an, wenn in der{" "}
              <code className="font-mono text-xs">.env</code> zusätzlich <code className="font-mono text-xs">STRIPE_LIVE_MODE_CONFIRMED=true</code>{" "}
              gesetzt ist. Bis dahin ist die Kasse gesperrt. Setzen Sie die Freigabe erst, wenn der Shop vollständig geprüft ist.
            </Alert>
          ) : null}
          {status.keyKind === "invalid" ? (
            <Alert tone="danger" title="Der hinterlegte Schlüssel ist kein gültiger Stripe-Schlüssel">
              <code className="font-mono text-xs">STRIPE_SECRET_KEY</code> muss mit <code className="font-mono text-xs">sk_test_</code> bzw.{" "}
              <code className="font-mono text-xs">sk_live_</code> beginnen (oder ein eingeschränkter Schlüssel <code className="font-mono text-xs">rk_…</code> sein).
            </Alert>
          ) : null}
          {status.configured && !status.webhookSecretSet ? (
            <Alert tone="danger" title="Das Webhook-Secret fehlt">
              Ohne <code className="font-mono text-xs">STRIPE_WEBHOOK_SECRET</code> lehnt der Shop alle Benachrichtigungen von Stripe ab: Bezahlte
              Bestellungen würden nicht als bezahlt erkannt. Richten Sie den Webhook wie unten beschrieben ein.
            </Alert>
          ) : null}
          {status.accountError ? (
            <Alert tone="danger" title="Stripe hat den Schlüssel nicht akzeptiert">
              Der Abruf des Stripe-Kontos ist fehlgeschlagen: {status.accountError}
            </Alert>
          ) : null}

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Section title="Konfiguration">
              <DataList
                className="rounded-xl border border-border bg-surface px-5 shadow-xs"
                items={[
                  { label: "Geheimer Schlüssel (STRIPE_SECRET_KEY)", value: KEY_KIND[status.keyKind] },
                  { label: "Zahlungen möglich", value: <YesNo value={status.configured} /> },
                  { label: "Webhook-Secret gesetzt (STRIPE_WEBHOOK_SECRET)", value: <YesNo value={status.webhookSecretSet} yes="Gesetzt" no="Fehlt" /> },
                  {
                    label: "Live-Freigabe (STRIPE_LIVE_MODE_CONFIRMED)",
                    value: <Badge tone={status.liveModeConfirmed ? "danger" : "neutral"}>{status.liveModeConfirmed ? "Erteilt" : "Nicht erteilt"}</Badge>,
                  },
                ]}
              />
            </Section>

            <Section title="Stripe-Konto">
              {status.account ? (
                <DataList
                  className="rounded-xl border border-border bg-surface px-5 shadow-xs"
                  items={[
                    { label: "Konto-ID", value: <span className="font-mono text-xs">{status.account.id}</span> },
                    { label: "Land", value: countryLabel(status.account.country) },
                    { label: "Standardwährung", value: status.account.defaultCurrency?.toUpperCase() ?? "–" },
                    { label: "Angaben bei Stripe vollständig", value: <YesNo value={status.account.detailsSubmitted} /> },
                    { label: "Zahlungen freigeschaltet", value: <YesNo value={status.account.chargesEnabled} /> },
                    { label: "Auszahlungen freigeschaltet", value: <YesNo value={status.account.payoutsEnabled} /> },
                  ]}
                />
              ) : (
                <p className="rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
                  {status.configured ? "Die Kontodaten konnten nicht abgerufen werden." : "Ohne gültigen Schlüssel gibt es keine Kontodaten."}
                </p>
              )}
              {status.account && status.account.defaultCurrency && status.account.defaultCurrency.toLowerCase() !== "eur" ? (
                <Alert tone="warning">Die Standardwährung des Stripe-Kontos ist nicht Euro. Der Shop rechnet ausschließlich in Euro ab – dabei können Umrechnungsgebühren anfallen.</Alert>
              ) : null}
            </Section>
          </div>

          <Section title="Webhook" description="Über den Webhook meldet Stripe abgeschlossene Zahlungen, abgelaufene Kassen, Erstattungen und Streitfälle an den Shop.">
            <DataList
              className="rounded-xl border border-border bg-surface px-5 shadow-xs"
              items={[
                { label: "Endpunkt-URL (aus APP_URL)", value: <code className="font-mono text-xs break-all select-all">{webhookUrl}</code> },
                { label: "Zu abonnierende Events", value: `${STRIPE_WEBHOOK_EVENTS.length} (siehe Tabelle)` },
              ]}
            />
            {localUrl ? (
              <Alert tone="info" title="Lokale Adresse">
                Stripe erreicht <code className="font-mono text-xs">localhost</code> nicht direkt. Für lokale Tests leitet die Stripe CLI die Events
                weiter: <code className="font-mono text-xs">stripe listen --forward-to {webhookUrl}</code> – das dabei angezeigte Secret (
                <code className="font-mono text-xs">whsec_…</code>) gehört in <code className="font-mono text-xs">STRIPE_WEBHOOK_SECRET</code>.
              </Alert>
            ) : null}
            {insecureUrl ? (
              <Alert tone="danger" title="APP_URL verwendet kein HTTPS">
                Stripe stellt Webhooks im Live-Modus nur an HTTPS-Adressen zu. Bitte <code className="font-mono text-xs">APP_URL</code> auf die
                öffentliche HTTPS-Adresse des Shops setzen.
              </Alert>
            ) : null}
            <Table label="Zu abonnierende Stripe-Events">
              <TableHeader>
                <TableRow>
                  <TableHead>Event</TableHead>
                  <TableHead>Wofür der Shop es braucht</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {STRIPE_WEBHOOK_EVENTS.map((event) => (
                  <TableRow key={event.type}>
                    <TableCell className="font-mono text-xs whitespace-nowrap select-all">{event.type}</TableCell>
                    <TableCell className="text-muted-foreground">{event.purpose}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>

          <HelpDetails summary="So richten Sie Stripe ein – und warum die Schlüssel nicht hier eingegeben werden" open={!status.configured}>
            <p>
              Der geheime Schlüssel erlaubt Abbuchungen und Erstattungen. Er wird deshalb <strong>nicht in der Datenbank gespeichert und nicht über
              diese Oberfläche eingegeben</strong>, sondern steht ausschließlich in der Datei <code className="font-mono text-xs">.env</code> auf dem
              Server (bzw. in den Umgebungsvariablen des Hostings). So gelangt er weder in Datensicherungen der Datenbank noch in Protokolle, und
              ein gekapertes Verwaltungskonto kann ihn weder lesen noch austauschen.
            </p>
            <ol className="flex list-decimal flex-col gap-2 pl-5">
              <li>
                Im Stripe-Dashboard unter <strong>Entwickler → API-Schlüssel</strong> den geheimen Schlüssel kopieren – zum Einrichten und Testen den{" "}
                <strong>Testschlüssel</strong> (<code className="font-mono text-xs">sk_test_…</code>).
              </li>
              <li>
                In der <code className="font-mono text-xs">.env</code> eintragen: <code className="font-mono text-xs">STRIPE_SECRET_KEY=…</code>
              </li>
              <li>
                Im Dashboard unter <strong>Entwickler → Webhooks</strong> einen Endpunkt mit der oben gezeigten URL anlegen und genau die Events aus
                der Tabelle abonnieren.
              </li>
              <li>
                Das Signatur-Secret des Endpunkts (<code className="font-mono text-xs">whsec_…</code>) in die <code className="font-mono text-xs">.env</code>{" "}
                eintragen: <code className="font-mono text-xs">STRIPE_WEBHOOK_SECRET=…</code>
              </li>
              <li>Die Anwendung neu starten und diese Seite neu laden – Modus, Konto und Webhook-Secret müssen dann stimmen.</li>
              <li>Eine Testbestellung mit einer Stripe-Testkarte durchführen und prüfen, dass sie in der Verwaltung als „Bezahlt“ erscheint.</li>
            </ol>
            <p>
              <strong>Live-Betrieb:</strong> Erst wenn alles geprüft ist, Live-Schlüssel und das Secret eines Live-Webhooks eintragen und zusätzlich{" "}
              <code className="font-mono text-xs">STRIPE_LIVE_MODE_CONFIRMED=true</code> setzen. Test- und Live-Modus haben getrennte Schlüssel, getrennte
              Webhooks und getrennte Secrets.
            </p>
          </HelpDetails>
        </div>
      )}
    </>
  );
}
