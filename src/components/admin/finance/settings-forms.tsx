"use client";

import { useState, type ReactNode } from "react";
import { ActionMessage, Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox, RadioGroup } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { ConfirmButton, SubmitButton } from "@/components/ui/form-buttons";
import { Input, Select, Textarea } from "@/components/ui/input";
import type { ActionResult } from "@/lib/ui/action";
import { financeErrorMessage } from "./errors";
import { useFormAction, type FormAction } from "./use-form-action";

type Option = { value: string; label: string };

/** Erste Fehlermeldung eines Feldes; Listenfelder melden Fehler auch unter "feld.0", "feld.1" ... */
function errorOf(result: ActionResult<unknown> | null, field: string): string | undefined {
  if (!result || result.ok || !result.fieldErrors) return undefined;
  const direct = result.fieldErrors[field]?.[0];
  if (direct) return direct;
  const nested = Object.keys(result.fieldErrors).find((key) => key.startsWith(`${field}.`));
  return nested ? result.fieldErrors[nested]?.[0] : undefined;
}

function FormFooter({ result, pending, success, children }: { result: ActionResult<unknown> | null; pending: boolean; success: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-t border-border pt-5">
      <ActionMessage result={result} translate={financeErrorMessage} success={success} />
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending}>Speichern</SubmitButton>
        {children}
      </div>
    </div>
  );
}

function Group({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-5">
      <legend className="mb-1 text-base font-semibold text-foreground">{title}</legend>
      {description ? <p className="-mt-3 max-w-prose-wide text-sm text-muted-foreground">{description}</p> : null}
      {children}
    </fieldset>
  );
}

/* ------------------------------------------------------------------ */
/* Shop                                                                */
/* ------------------------------------------------------------------ */

export type ShopFormValues = {
  name: string;
  defaultLocale: string;
  locales: string[];
  supportEmail: string;
  shipToCountries: string[];
  unpaidOrderTimeoutMinutes: number;
};

export function ShopSettingsForm({ action, values, locales, countries }: { action: FormAction; values: ShopFormValues; locales: Option[]; countries: Option[] }) {
  const { result, pending, onSubmit } = useFormAction(action);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(values.shipToCountries));
  const [minutes, setMinutes] = useState(String(values.unpaidOrderTimeoutMinutes));

  const toggle = (code: string, checked: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(code);
      else next.delete(code);
      return next;
    });
  const minutesNumber = /^\d+$/.test(minutes.trim()) ? Number(minutes) : null;
  const duration =
    minutesNumber === null
      ? undefined
      : minutesNumber % 1440 === 0 && minutesNumber >= 1440
        ? `= ${minutesNumber / 1440} ${minutesNumber === 1440 ? "Tag" : "Tage"}`
        : minutesNumber >= 60
          ? `= ${Math.floor(minutesNumber / 60)} Std.${minutesNumber % 60 ? ` ${minutesNumber % 60} Min.` : ""}`
          : undefined;

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-8">
      <Group title="Allgemein">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field label="Name des Shops" required hint="Erscheint im Kopf des Shops, in E-Mails und in der Authenticator-App." error={errorOf(result, "name")}>
            <Input name="name" defaultValue={values.name} maxLength={100} autoComplete="off" />
          </Field>
          <Field
            label="Support-E-Mail"
            optionalLabel="empfohlen"
            hint="Kontaktadresse für Kunden, Antwortadresse der Shop-E-Mails und Empfänger von Systemmeldungen."
            error={errorOf(result, "supportEmail")}
          >
            <Input type="email" name="supportEmail" defaultValue={values.supportEmail} maxLength={320} autoComplete="off" />
          </Field>
        </div>
      </Group>

      <Group title="Sprachen" description="Aktive Sprachen sind im Shop wählbar. Die Standardsprache gilt, wenn die Sprache des Besuchers nicht angeboten wird.">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-sm font-medium text-foreground">Aktive Sprachen</legend>
            {locales.map((locale) => (
              <Checkbox key={locale.value} name="locales" value={locale.value} defaultChecked={values.locales.includes(locale.value)} label={locale.label} />
            ))}
            {errorOf(result, "locales") ? (
              <p role="alert" className="text-sm font-medium text-danger">
                {errorOf(result, "locales")}
              </p>
            ) : null}
          </fieldset>
          <Field label="Standardsprache" required error={errorOf(result, "defaultLocale")}>
            <Select name="defaultLocale" defaultValue={values.defaultLocale} options={locales} />
          </Field>
        </div>
      </Group>

      <Group
        title="Lieferländer"
        description="Nur in diese EU-Staaten kann bestellt werden. Für jedes Lieferland müssen Versandtarife und – bei Fernverkäufen über der Schwelle – Steuersätze gepflegt sein."
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" size="sm" onClick={() => setSelected(new Set(countries.map((country) => country.value)))}>
            Alle auswählen
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
            Auswahl leeren
          </Button>
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {selected.size} von {countries.length} gewählt
          </span>
        </div>
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {countries.map((country) => (
            <Checkbox
              key={country.value}
              name="shipToCountries"
              value={country.value}
              checked={selected.has(country.value)}
              onChange={(event) => toggle(country.value, event.target.checked)}
              label={country.label}
            />
          ))}
        </div>
        {errorOf(result, "shipToCountries") ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {errorOf(result, "shipToCountries")}
          </p>
        ) : null}
      </Group>

      <Group title="Zahlungsfrist" description="Unbezahlte Bestellungen werden nach dieser Zeit automatisch storniert; der reservierte Bestand wird wieder frei.">
        <Field label="Frist in Minuten" required hint={duration ?? "Mindestens 15 Minuten, höchstens 14 Tage (20160 Minuten)."} error={errorOf(result, "unpaidOrderTimeoutMinutes")} className="max-w-xs">
          <Input name="unpaidOrderTimeoutMinutes" value={minutes} onChange={(event) => setMinutes(event.target.value)} inputMode="numeric" autoComplete="off" />
        </Field>
      </Group>

      <FormFooter result={result} pending={pending} success="Die Shop-Einstellungen wurden gespeichert." />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Unternehmen                                                         */
/* ------------------------------------------------------------------ */

export type CompanyFormValues = {
  legalName: string;
  vatNumber: string;
  codiceFiscale: string;
  line1: string;
  postalCode: string;
  city: string;
  province: string;
  country: string;
  pec: string;
  email: string;
  phone: string;
  reaNumber: string;
  iban: string;
};

export function CompanySettingsForm({ action, values, countries }: { action: FormAction; values: CompanyFormValues; countries: Option[] }) {
  const { result, pending, onSubmit } = useFormAction(action);
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-8">
      <Group title="Identität" description="Diese Angaben stehen auf Rechnungen, im FatturaPA-XML, im Impressum und im Fuß der E-Mails.">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field label="Firma bzw. vollständiger Name des Inhabers" hint="Wie im Registro delle Imprese bzw. bei der Agenzia delle Entrate geführt." error={errorOf(result, "legalName")} className="sm:col-span-2">
            <Input name="legalName" defaultValue={values.legalName} maxLength={200} autoComplete="organization" />
          </Field>
          <Field label="Partita IVA" hint="11 Ziffern, ohne „IT“. Die Prüfziffer wird kontrolliert." error={errorOf(result, "vatNumber")}>
            <Input name="vatNumber" defaultValue={values.vatNumber} maxLength={16} inputMode="numeric" autoComplete="off" />
          </Field>
          <Field label="Codice Fiscale" hint="16 Zeichen (natürliche Person) oder 11 Ziffern. Das Prüfzeichen wird kontrolliert." error={errorOf(result, "codiceFiscale")}>
            <Input name="codiceFiscale" defaultValue={values.codiceFiscale} maxLength={20} autoComplete="off" autoCapitalize="characters" />
          </Field>
          <Field label="REA-Nummer" optionalLabel="falls eingetragen" hint="z. B. BZ-123456" error={errorOf(result, "reaNumber")}>
            <Input name="reaNumber" defaultValue={values.reaNumber} maxLength={40} autoComplete="off" />
          </Field>
        </div>
      </Group>

      <Group title="Sitz">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-6">
          <Field label="Straße und Hausnummer" error={errorOf(result, "line1")} className="sm:col-span-6">
            <Input name="line1" defaultValue={values.line1} maxLength={200} autoComplete="street-address" />
          </Field>
          <Field label="CAP" error={errorOf(result, "postalCode")} className="sm:col-span-2">
            <Input name="postalCode" defaultValue={values.postalCode} maxLength={16} inputMode="numeric" autoComplete="postal-code" />
          </Field>
          <Field label="Ort" error={errorOf(result, "city")} className="sm:col-span-3">
            <Input name="city" defaultValue={values.city} maxLength={100} autoComplete="address-level2" />
          </Field>
          <Field label="Provinz" hint="Kürzel" error={errorOf(result, "province")} className="sm:col-span-1">
            <Input name="province" defaultValue={values.province} maxLength={2} autoComplete="address-level1" autoCapitalize="characters" />
          </Field>
          <Field label="Land" required hint="Für FatturaPA muss der Sitz in Italien liegen." error={errorOf(result, "country")} className="sm:col-span-3">
            <Select name="country" defaultValue={values.country} options={countries} />
          </Field>
        </div>
      </Group>

      <Group title="Kontakt und Bank">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field label="E-Mail" hint="Erscheint im Impressum; Absender der Shop-E-Mails, falls SMTP_FROM nicht gesetzt ist." error={errorOf(result, "email")}>
            <Input type="email" name="email" defaultValue={values.email} maxLength={320} autoComplete="email" />
          </Field>
          <Field label="PEC" hint="Zertifizierte E-Mail-Adresse (posta elettronica certificata)." error={errorOf(result, "pec")}>
            <Input type="email" name="pec" defaultValue={values.pec} maxLength={320} autoComplete="off" />
          </Field>
          <Field label="Telefon" error={errorOf(result, "phone")}>
            <Input type="tel" name="phone" defaultValue={values.phone} maxLength={40} autoComplete="tel" />
          </Field>
          <Field label="IBAN" optionalLabel="optional" hint="Für Zahlungsangaben auf Rechnungen. Die Prüfziffern werden kontrolliert." error={errorOf(result, "iban")}>
            <Input name="iban" defaultValue={values.iban} maxLength={42} autoComplete="off" autoCapitalize="characters" />
          </Field>
        </div>
      </Group>

      <FormFooter result={result} pending={pending} success="Die Unternehmensdaten wurden gespeichert. Sie gelten für neu ausgestellte Dokumente." />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Steuern                                                             */
/* ------------------------------------------------------------------ */

export type TaxFormValues = {
  regime: "forfettario" | "ordinario";
  ossRegistered: boolean;
  pricesIncludeVat: boolean;
  forfettarioRevenueLimit: string;
  forfettarioCoefficient: string;
  forfettarioSubstituteTax: string;
  inpsRate: string;
  invoiceSeries: string;
  creditNoteSeries: string;
  receiptSeries: string;
};

const REGIME_CONSEQUENCES: Record<TaxFormValues["regime"], { title: string; points: string[] }> = {
  forfettario: {
    title: "Folgen des Regime forfettario",
    points: [
      "Auf Rechnungen und Belegen wird keine IVA ausgewiesen; der Shoppreis ist der Endpreis. Dokumente tragen den gesetzlichen Hinweis auf das Regime.",
      "Vorsteuer aus Einkäufen ist nicht abziehbar – Kosten zählen brutto.",
      "Rechnungen über 77,47 € ohne IVA unterliegen der Imposta di bollo von 2 €; der Shop weist sie am Dokument aus.",
      "Fernverkäufe an Privatkunden in anderen EU-Staaten: über der 10.000-€-Schwelle bzw. mit OSS-Registrierung wird die IVA des Bestimmungslands berechnet und über OSS gemeldet.",
      "Es gilt die Umsatzgrenze (unten einstellbar). Wird sie überschritten, endet das Regime – siehe Auswertungen → Forfettario.",
    ],
  },
  ordinario: {
    title: "Folgen des Regime ordinario",
    points: [
      "Auf allen Dokumenten wird IVA ausgewiesen: italienische IVA im Inland und unter der Fernverkaufsschwelle, IVA des Bestimmungslands im OSS-Verfahren.",
      "Lieferungen an Unternehmen in anderen EU-Staaten mit geprüfter USt-IdNr. sind steuerfrei (Reverse Charge).",
      "Vorsteuer aus Einkäufen und Ausgaben ist abziehbar; die IVA wird periodisch abgerechnet (Auswertungen → IVA-Übersicht).",
      "Umsatzgrenze, Rentabilitätskoeffizient und Imposta sostitutiva des Regime forfettario spielen keine Rolle mehr.",
    ],
  },
};

export function TaxSettingsForm({ action, values, hasDocuments }: { action: FormAction; values: TaxFormValues; hasDocuments: boolean }) {
  const [regime, setRegime] = useState<TaxFormValues["regime"]>(values.regime);
  // Zuletzt gespeichertes Regime: nach einem erfolgreichen Wechsel verschwindet der Bestaetigungshinweis.
  const [savedRegime, setSavedRegime] = useState<TaxFormValues["regime"]>(values.regime);
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => setSavedRegime(regime) });
  const regimeChanged = regime !== savedRegime;
  const consequences = REGIME_CONSEQUENCES[regime];

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-8">
      <Group title="Steuerregime">
        <RadioGroup
          legend="Regime"
          hideLegend
          name="regime"
          variant="cards"
          value={regime}
          onValueChange={(value) => setRegime(value === "ordinario" ? "ordinario" : "forfettario")}
          error={errorOf(result, "regime")}
          options={[
            {
              value: "forfettario",
              label: "Regime forfettario",
              description: "Pauschalregime für kleine Unternehmen: keine IVA auf Verkäufe, kein Vorsteuerabzug, Imposta sostitutiva auf ein pauschal ermitteltes Einkommen.",
            },
            {
              value: "ordinario",
              label: "Regime ordinario",
              description: "Regelbesteuerung: IVA auf Verkäufe, Vorsteuerabzug, periodische IVA-Abrechnung.",
            },
          ]}
        />
        <Alert tone="info" title={consequences.title}>
          <ul className="flex list-disc flex-col gap-1.5 pl-5">
            {consequences.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </Alert>
        {regimeChanged ? (
          <Alert tone="warning" live title="Sie ändern das Steuerregime">
            <p>
              Der Wechsel gilt ab dem Speichern für alle <strong>neuen</strong> Bestellungen und Dokumente. Bereits ausgestellte Rechnungen,
              Belege und Gutschriften bleiben unverändert. Ein Regimewechsel ist steuerlich nur zu bestimmten Zeitpunkten zulässig (in der Regel
              zum Jahreswechsel) – bitte vorher mit der Steuerberatung abstimmen und die Preise prüfen
              {values.pricesIncludeVat ? " (Bruttopreise bleiben gleich, der enthaltene Steueranteil ändert sich)" : ""}.
            </p>
            <Checkbox
              className="mt-3"
              name="confirmRegimeChange"
              label="Ich habe den Wechsel mit der Steuerberatung abgestimmt und möchte das Regime jetzt umstellen."
              error={result && !result.ok && result.code === "regime_change_unconfirmed" ? financeErrorMessage(result.code) : undefined}
            />
          </Alert>
        ) : null}
      </Group>

      <Group title="Verkäufe in andere EU-Staaten und Preise">
        <Checkbox
          name="ossRegistered"
          defaultChecked={values.ossRegistered}
          label="Beim OSS (Sportello Unico, One-Stop-Shop) registriert"
          description="Aktivieren Sie das erst nach erfolgter Registrierung. Fernverkäufe an Privatkunden werden dann immer mit der IVA des Bestimmungslands berechnet – unabhängig von der 10.000-€-Schwelle. Ohne Registrierung stellt der Shop automatisch um, sobald die Schwelle im laufenden Jahr erreicht ist."
        />
        <Checkbox
          name="pricesIncludeVat"
          defaultChecked={values.pricesIncludeVat}
          label="Artikel- und Versandpreise verstehen sich inklusive Umsatzsteuer"
          description="Empfohlen für den Verkauf an Privatkunden: überall in der EU derselbe Endpreis; die enthaltene Steuer wird je nach Land herausgerechnet. Ohne Haken sind die hinterlegten Preise Nettopreise und die Steuer kommt in der Kasse hinzu. Eine Änderung wirkt sofort auf alle angezeigten Preise – hinterlegte Beträge werden nicht umgerechnet."
        />
      </Group>

      <Group
        title="Parameter des Regime forfettario"
        description="Grundlage der Grenzwarnung und der Schätzung unter Auswertungen → Forfettario. Die Werte hängen von Tätigkeit (ATECO-Code) und persönlicher Situation ab – bitte von der Steuerberatung bestätigen lassen."
      >
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Umsatzgrenze in €" required hint="Gesetzlich derzeit 85.000 €." error={errorOf(result, "forfettarioRevenueLimit")}>
            <Input name="forfettarioRevenueLimit" defaultValue={values.forfettarioRevenueLimit} inputMode="decimal" autoComplete="off" />
          </Field>
          <Field label="Rentabilitätskoeffizient in %" required hint="Handel: 40 %." error={errorOf(result, "forfettarioCoefficient")}>
            <Input name="forfettarioCoefficient" defaultValue={values.forfettarioCoefficient} inputMode="decimal" autoComplete="off" />
          </Field>
          <Field label="Imposta sostitutiva in %" required hint="15 %, in den ersten fünf Jahren ggf. 5 %." error={errorOf(result, "forfettarioSubstituteTax")}>
            <Input name="forfettarioSubstituteTax" defaultValue={values.forfettarioSubstituteTax} inputMode="decimal" autoComplete="off" />
          </Field>
          <Field label="INPS-Beitragssatz in %" required hint="Gestione Commercianti; nur für die Schätzung." error={errorOf(result, "inpsRate")}>
            <Input name="inpsRate" defaultValue={values.inpsRate} inputMode="decimal" autoComplete="off" />
          </Field>
        </div>
      </Group>

      <Group title="Nummernkreise" description="Kürzel vor der laufenden Nummer, z. B. „FT 2026/000001“. Jede Dokumentart braucht ein eigenes Kürzel.">
        <Alert tone="warning" title="Änderungen gelten nur für neue Dokumente">
          Bereits ausgestellte Dokumente behalten ihre Nummer. Ein neues Kürzel beginnt im laufenden Jahr wieder bei 1 – die bisherige Reihe wird nicht
          fortgesetzt.{" "}
          {hasDocuments
            ? "Es wurden bereits Dokumente ausgestellt: Ändern Sie die Kürzel möglichst nur zum Jahreswechsel, damit die Nummerierung je Jahr lückenlos und nachvollziehbar bleibt."
            : "Bisher wurde noch kein Dokument ausgestellt – jetzt ist der richtige Zeitpunkt, die Kürzel festzulegen."}
        </Alert>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
          <Field label="Rechnungen" required error={errorOf(result, "invoiceSeries")}>
            <Input name="invoiceSeries" defaultValue={values.invoiceSeries} maxLength={8} autoComplete="off" autoCapitalize="characters" />
          </Field>
          <Field label="Gutschriften" required error={errorOf(result, "creditNoteSeries")}>
            <Input name="creditNoteSeries" defaultValue={values.creditNoteSeries} maxLength={8} autoComplete="off" autoCapitalize="characters" />
          </Field>
          <Field label="Zahlungsbelege" required error={errorOf(result, "receiptSeries")}>
            <Input name="receiptSeries" defaultValue={values.receiptSeries} maxLength={8} autoComplete="off" autoCapitalize="characters" />
          </Field>
        </div>
      </Group>

      <FormFooter result={result} pending={pending} success="Die Steuereinstellungen wurden gespeichert. Sie gelten für neue Bestellungen und Dokumente." />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Steuersaetze                                                        */
/* ------------------------------------------------------------------ */

export type VatRateFormValues = { country: string; vatClass: string; rate: string; validFrom: string };

export function VatRateForm({
  action,
  values,
  countries,
  classes,
  editing,
}: {
  action: FormAction<{ seeded: boolean }>;
  values: VatRateFormValues;
  countries: Option[];
  classes: Option[];
  /** true: ein vorhandener Satz wurde zum Bearbeiten uebernommen. */
  editing: boolean;
}) {
  const { result, pending, onSubmit } = useFormAction(action);
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        <Field label="Land" required error={errorOf(result, "country")}>
          <Select name="country" defaultValue={values.country} placeholder="Bitte wählen" options={countries} />
        </Field>
        <Field label="Steuerklasse" required error={errorOf(result, "vatClass")}>
          <Select name="vatClass" defaultValue={values.vatClass} options={classes} />
        </Field>
        <Field label="Satz in %" required hint="z. B. 22 oder 5,5" error={errorOf(result, "rate")}>
          <Input name="rate" defaultValue={values.rate} inputMode="decimal" autoComplete="off" />
        </Field>
        <Field label="Gültig ab" required hint="Erster Tag, an dem der Satz gilt." error={errorOf(result, "validFrom")}>
          <Input type="date" name="validFrom" defaultValue={values.validFrom} />
        </Field>
      </div>
      <p className="text-sm text-muted-foreground">
        Gleiches Land, gleiche Klasse und gleiches Datum überschreiben den vorhandenen Satz. Für eine Satzänderung zu einem Stichtag legen Sie einen
        neuen Eintrag mit dem neuen „Gültig ab“ an – der bisherige Satz bleibt für ältere Bestellungen erhalten.
      </p>
      <div className="flex flex-col gap-3">
        <ActionMessage
          result={result}
          translate={financeErrorMessage}
          success={
            result?.ok && result.data.seeded
              ? "Der Satz wurde gespeichert. Zugleich wurde die eingebaute Tabelle in die Datenbank übernommen, damit alle übrigen Länder ihre Sätze behalten."
              : "Der Satz wurde gespeichert."
          }
        />
        <div>
          <SubmitButton pending={pending}>{editing ? "Satz speichern" : "Satz anlegen"}</SubmitButton>
        </div>
      </div>
    </form>
  );
}

export function SeedVatRatesForm({ action, label }: { action: FormAction<{ added: number }>; label: string }) {
  const { result, pending, onSubmit } = useFormAction(action);
  return (
    <form onSubmit={onSubmit} className="flex flex-col items-start gap-3">
      <SubmitButton pending={pending} variant="secondary" size="sm">
        {label}
      </SubmitButton>
      <ActionMessage
        result={result}
        translate={financeErrorMessage}
        success={result?.ok ? (result.data.added === 0 ? "Es fehlte kein Eintrag – die Tabelle war bereits vollständig." : `${result.data.added} Einträge wurden übernommen.`) : undefined}
      />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Rechtliches                                                         */
/* ------------------------------------------------------------------ */

export function LegalSettingsForm({ action, values }: { action: FormAction; values: { withdrawalDays: number; extraImprint: string } }) {
  const { result, pending, onSubmit } = useFormAction(action);
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <Field
        label="Widerrufsfrist in Tagen"
        required
        hint="Gesetzliche Mindestfrist in der EU: 14 Tage. Eine längere Frist ist ein freiwilliges Zugeständnis und gilt für alle Lieferländer."
        error={errorOf(result, "withdrawalDays")}
        className="max-w-xs"
      >
        <Input name="withdrawalDays" defaultValue={String(values.withdrawalDays)} inputMode="numeric" autoComplete="off" />
      </Field>
      <Field
        label="Zusatztext im Impressum"
        optionalLabel="optional"
        hint="Freitext, der unverändert in allen Sprachen unter dem Impressum erscheint – z. B. Aufsichtsbehörde, Berufskammer oder ein Hinweis zur Streitbeilegung. Absätze durch eine Leerzeile trennen; HTML wird nicht ausgeführt."
        error={errorOf(result, "extraImprint")}
      >
        <Textarea name="extraImprint" defaultValue={values.extraImprint} maxLength={5000} rows={8} />
      </Field>
      <FormFooter result={result} pending={pending} success="Die rechtlichen Einstellungen wurden gespeichert." />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* E-Mail                                                              */
/* ------------------------------------------------------------------ */

export function TestEmailForm({ action, recipient, smtpConfigured }: { action: FormAction<{ delivered: boolean; to: string }>; recipient: string; smtpConfigured: boolean }) {
  const { result, pending, onSubmit } = useFormAction(action);
  return (
    <form onSubmit={onSubmit} className="flex flex-col items-start gap-3">
      {smtpConfigured ? (
        <ConfirmButton
          variant="secondary"
          loading={pending}
          disabled={recipient === ""}
          title="Testnachricht senden?"
          description={`Es wird eine echte E-Mail an ${recipient} verschickt.`}
          confirmLabel="Senden"
          confirmVariant="primary"
        >
          Testnachricht senden
        </ConfirmButton>
      ) : (
        <SubmitButton pending={pending} variant="secondary" disabled={recipient === ""}>
          Testnachricht protokollieren
        </SubmitButton>
      )}
      <ActionMessage
        result={result}
        translate={financeErrorMessage}
        success={
          result?.ok
            ? result.data.delivered
              ? `Die Testnachricht wurde an den SMTP-Server übergeben (Empfänger: ${result.data.to}). Bitte prüfen Sie das Postfach – auch den Spam-Ordner.`
              : "Es ist kein SMTP-Server eingerichtet: Die Nachricht wurde nur im E-Mail-Protokoll vermerkt und nicht verschickt."
            : undefined
        }
      />
    </form>
  );
}
