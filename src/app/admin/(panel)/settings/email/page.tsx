import type { Metadata } from "next";
import Link from "next/link";
import { pageSettingsAccess } from "@/components/admin/finance/page-guard";
import { HelpDetails, Section } from "@/components/admin/finance/parts";
import { TestEmailForm } from "@/components/admin/finance/settings-forms";
import { SETTINGS_ROUTES, SettingsDenied, SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { DataList } from "@/components/ui/data-display";
import { env } from "@/lib/env";
import { getSettings } from "@/server/settings";
import { sendTestEmailAction } from "../actions";

export const metadata: Metadata = { title: "Einstellungen – E-Mail" };
export const dynamic = "force-dynamic";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default async function EmailSettingsPage() {
  const { canWrite } = await pageSettingsAccess();
  if (!canWrite) return <SettingsDenied active="email" title="E-Mail" />;
  const settings = await getSettings();
  const e = env();

  const host = e.SMTP_HOST.trim();
  const smtpConfigured = host !== "";
  const hasUser = e.SMTP_USER.trim() !== "";
  const hasPassword = e.SMTP_PASSWORD !== "";
  const sender = e.SMTP_FROM.trim() || settings.company.email.trim();
  const senderSource = e.SMTP_FROM.trim() ? "SMTP_FROM" : settings.company.email.trim() ? "E-Mail des Unternehmens" : null;
  const candidate = (settings.shop.supportEmail || settings.company.email).trim();
  const recipient = EMAIL.test(candidate) ? candidate : "";
  const encryption = e.SMTP_PORT === 465 ? "TLS ab Verbindungsaufbau (Port 465)" : "STARTTLS (in Produktion erzwungen, außer bei localhost)";

  return (
    <>
      <SettingsHeader
        active="email"
        title="E-Mail"
        description="Status des E-Mail-Versands (Bestellbestätigung, Versandmitteilung, Rechnung, Passwort-Reset, Lieferantenbestellungen, Systemmeldungen)."
      />
      <div className="flex flex-col gap-8">
        {smtpConfigured ? (
          <Alert tone="success" title="Ein SMTP-Server ist eingerichtet">
            E-Mails werden über <strong>{host}</strong> verschickt. Ob der Server die Zugangsdaten akzeptiert, zeigt die Testnachricht unten.
          </Alert>
        ) : (
          <Alert tone="warning" title="Kein SMTP-Server eingerichtet – E-Mails werden nicht verschickt">
            Der Shop vermerkt jede Nachricht nur im E-Mail-Protokoll. Kunden erhalten weder Bestellbestätigung noch Rechnung oder Passwort-Link.
            Vor dem Livegang muss ein SMTP-Server in der <code className="font-mono text-xs">.env</code> hinterlegt werden.
          </Alert>
        )}
        {smtpConfigured && !sender ? (
          <Alert tone="danger" title="Es ist kein Absender hinterlegt">
            Setzen Sie <code className="font-mono text-xs">SMTP_FROM</code> in der <code className="font-mono text-xs">.env</code> oder tragen Sie unter{" "}
            <Link href={SETTINGS_ROUTES.company} className="font-medium underline underline-offset-4">
              Unternehmen
            </Link>{" "}
            eine E-Mail-Adresse ein – sonst scheitert jeder Versand.
          </Alert>
        ) : null}

        <Section title="Konfiguration" description="Die Zugangsdaten stehen in der Datei .env auf dem Server und werden hier nicht angezeigt.">
          <DataList
            className="rounded-xl border border-border bg-surface px-5 shadow-xs"
            items={[
              { label: "SMTP-Server (SMTP_HOST)", value: smtpConfigured ? <span className="font-mono text-xs">{host}</span> : <Badge tone="warning">Nicht gesetzt</Badge> },
              { label: "Port (SMTP_PORT)", value: String(e.SMTP_PORT) },
              { label: "Verschlüsselung", value: encryption },
              { label: "Benutzername (SMTP_USER)", value: <Badge tone={hasUser ? "success" : "neutral"}>{hasUser ? "Gesetzt" : "Nicht gesetzt"}</Badge> },
              { label: "Passwort (SMTP_PASSWORD)", value: <Badge tone={hasPassword ? "success" : "neutral"}>{hasPassword ? "Gesetzt" : "Nicht gesetzt"}</Badge> },
              {
                label: "Absender",
                value: sender ? (
                  <span>
                    {sender} <span className="text-muted-foreground">({senderSource})</span>
                  </span>
                ) : (
                  <Badge tone="danger">Fehlt</Badge>
                ),
              },
              {
                label: "Antwortadresse (Support-E-Mail)",
                value: settings.shop.supportEmail.trim() || (
                  <Link href={SETTINGS_ROUTES.shop} className="text-accent underline-offset-4 hover:underline">
                    Nicht hinterlegt – unter „Shop“ eintragen
                  </Link>
                ),
              },
            ]}
          />
        </Section>

        <Section
          title="Testnachricht"
          description="Schickt eine Systemmeldung an die Adresse für Systemmeldungen (Support-E-Mail, ersatzweise die E-Mail des Unternehmens). Höchstens fünf Testnachrichten in zehn Minuten."
        >
          <SettingsPanel>
            {recipient ? (
              <p className="mb-4 text-sm text-foreground">
                Empfänger: <strong>{recipient}</strong>
              </p>
            ) : (
              <Alert tone="warning" className="mb-4" title="Kein Empfänger hinterlegt">
                Tragen Sie unter{" "}
                <Link href={SETTINGS_ROUTES.shop} className="font-medium underline underline-offset-4">
                  Shop
                </Link>{" "}
                eine gültige Support-E-Mail-Adresse ein. An diese Adresse gehen auch Systemmeldungen wie fehlgeschlagene Lieferantenbestellungen oder
                Streitfälle bei Stripe.
              </Alert>
            )}
            <TestEmailForm action={sendTestEmailAction} recipient={recipient} smtpConfigured={smtpConfigured} />
          </SettingsPanel>
        </Section>

        <HelpDetails summary="So richten Sie den Versand ein" open={!smtpConfigured}>
          <p>
            Tragen Sie die Zugangsdaten Ihres E-Mail-Anbieters in die <code className="font-mono text-xs">.env</code> ein und starten Sie die Anwendung
            neu: <code className="font-mono text-xs">SMTP_HOST</code>, <code className="font-mono text-xs">SMTP_PORT</code> (587 mit STARTTLS oder 465
            mit TLS), <code className="font-mono text-xs">SMTP_USER</code>, <code className="font-mono text-xs">SMTP_PASSWORD</code> und{" "}
            <code className="font-mono text-xs">SMTP_FROM</code> (z. B. <code className="font-mono text-xs">Shopname &lt;bestellung@ihre-domain.it&gt;</code>).
          </p>
          <p>
            Damit Nachrichten nicht im Spam landen, sollte die Absenderdomain <strong>SPF, DKIM und DMARC</strong> für den verwendeten Anbieter
            eingerichtet haben. Die Zugangsdaten werden aus demselben Grund wie die Stripe-Schlüssel nicht in der Oberfläche gepflegt: Sie bleiben
            außerhalb der Datenbank und ihrer Sicherungen.
          </p>
        </HelpDetails>
      </div>
    </>
  );
}
