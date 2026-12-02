import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { DataList, type DataListItem } from "@/components/ui/data-display";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { countryName } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import type { LegalCompany, LegalFacts, LegalShippingRate } from "./facts";
import { formatWeight, sortCountries, telHref, weightLabel } from "./format";

/** Uebersetzer des Namensraums "legal" (Schluessel als Punktpfad). */
export type LegalText = (key: string, values?: Record<string, string | number>) => string;

type WidgetProps = { facts: LegalFacts; text: LegalText; locale: string };

const inlineLink = "rounded-xs text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover";

/** Partita IVA mit Laenderpraefix, wie sie im innergemeinschaftlichen Verkehr angegeben wird. */
function vatDisplay(company: LegalCompany): string {
  return /^\d{11}$/.test(company.vatNumber) ? `IT${company.vatNumber}` : company.vatNumber;
}

function postalLines(company: LegalCompany, locale: string): string[] {
  return [company.street, company.cityLine, company.country ? countryName(company.country, locale) : ""].filter((line) => line.length > 0);
}

function MissingCompany({ text }: { text: LegalText }) {
  return (
    <Alert tone="info" title={text("labels.companyMissingTitle")}>
      {text("labels.companyMissingText")}
    </Alert>
  );
}

function Mail({ address }: { address: string }) {
  return (
    <a href={`mailto:${address}`} className={`${inlineLink} break-all`}>
      {address}
    </a>
  );
}

/** Anbieter: Name, Anschrift und Registerangaben - nur, was in den Einstellungen hinterlegt ist. */
export function CompanyBlock({ facts, text, locale }: WidgetProps) {
  const { company } = facts;
  if (!facts.hasIdentity) return <MissingCompany text={text} />;

  const lines = postalLines(company, locale);
  const register: DataListItem[] = [];
  if (company.vatNumber) register.push({ key: "vat", label: text("labels.vatNumber"), value: vatDisplay(company) });
  if (company.codiceFiscale) register.push({ key: "cf", label: text("labels.codiceFiscale"), value: company.codiceFiscale });
  if (company.reaNumber) register.push({ key: "rea", label: text("labels.rea"), value: company.reaNumber });

  return (
    <div className="flex flex-col gap-5 rounded-xl border border-border bg-surface p-5 sm:p-6 print:border-0 print:p-0">
      <address className="flex flex-col gap-0.5 text-base text-foreground not-italic">
        {company.legalName ? <span className="font-semibold">{company.legalName}</span> : null}
        {lines.length > 0 ? <span className="sr-only">{text("labels.address")}: </span> : null}
        {lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </address>
      {register.length > 0 ? <DataList layout="grid" items={register} className="border-t border-border pt-5" /> : null}
    </div>
  );
}

/** Kontaktwege: E-Mail, PEC, Telefon. */
export function ContactBlock({ facts, text }: WidgetProps) {
  const { company } = facts;
  const items: DataListItem[] = [];
  if (company.email) items.push({ key: "email", label: text("labels.email"), value: <Mail address={company.email} /> });
  if (company.pec) items.push({ key: "pec", label: text("labels.pec"), value: <Mail address={company.pec} /> });
  if (company.phone) {
    items.push({
      key: "phone",
      label: text("labels.phone"),
      value: (
        <a href={telHref(company.phone)} className={inlineLink}>
          {company.phone}
        </a>
      ),
    });
  }
  if (items.length === 0) return null;
  return <DataList layout="grid" items={items} className="rounded-xl border border-border bg-surface p-5 sm:p-6 print:border-0 print:p-0" />;
}

/** Empfaenger der Widerrufserklaerung: Name, Anschrift, E-Mail, Telefon. */
export function AddresseeBlock({ facts, text, locale }: WidgetProps) {
  const { company } = facts;
  const lines = postalLines(company, locale);
  if (!company.legalName && lines.length === 0 && !company.email && !company.phone) return <MissingCompany text={text} />;
  return (
    <address className="flex flex-col gap-0.5 rounded-xl border border-border bg-surface p-5 text-base text-foreground not-italic sm:p-6 print:border-0 print:p-0">
      {company.legalName ? <span className="font-semibold">{company.legalName}</span> : null}
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
      {company.email ? (
        <span className="mt-2">
          {text("labels.email")}: <Mail address={company.email} />
        </span>
      ) : null}
      {company.phone ? (
        <span>
          {text("labels.phone")}:{" "}
          <a href={telHref(company.phone)} className={inlineLink}>
            {company.phone}
          </a>
        </span>
      ) : null}
    </address>
  );
}

function FormLine({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-1 break-inside-avoid">
      <span className="text-sm text-muted-foreground print:text-foreground">{label}</span>
      <span aria-hidden="true" className="block h-8 border-b border-border-strong" />
    </div>
  );
}

/** Muster-Widerrufsformular nach Anhang I Teil B der Richtlinie 2011/83/EU - zum Ausdrucken oder Abschreiben. */
export function WithdrawalForm({ facts, text, locale }: WidgetProps) {
  const { company } = facts;
  const lines = [company.legalName, ...postalLines(company, locale), company.email].filter((line) => line.length > 0);
  return (
    <div className="flex flex-col gap-5 rounded-xl border border-border-strong bg-surface p-5 sm:p-8 print:break-inside-avoid print:border print:border-black">
      <p className="font-display text-xl font-medium tracking-display text-foreground">{text("withdrawal.formFields.heading")}</p>
      {lines.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="text-sm text-muted-foreground print:text-foreground">{text("withdrawal.formFields.to")}</span>
          <address className="flex flex-col text-base text-foreground not-italic">
            {lines.map((line) => (
              <span key={line} className="break-words">
                {line}
              </span>
            ))}
          </address>
        </div>
      ) : (
        <FormLine label={text("withdrawal.formFields.to")} />
      )}
      <div className="flex flex-col gap-1">
        <p className="text-base text-foreground">{text("withdrawal.formFields.statement")}</p>
        <span aria-hidden="true" className="block h-8 border-b border-border-strong" />
        <span aria-hidden="true" className="block h-8 border-b border-border-strong" />
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <FormLine label={text("withdrawal.formFields.ordered")} />
        <FormLine label={text("withdrawal.formFields.received")} />
      </div>
      <FormLine label={text("withdrawal.formFields.name")} />
      <FormLine label={text("withdrawal.formFields.address")} />
      <div className="grid gap-5 sm:grid-cols-2">
        <FormLine label={text("withdrawal.formFields.signature")} />
        <FormLine label={text("withdrawal.formFields.date")} />
      </div>
      <p className="text-sm text-muted-foreground print:text-foreground">{text("withdrawal.formFields.footnote")}</p>
    </div>
  );
}

/** Technische Namen der Cookies bzw. Speichereintraege, wie der Shop sie tatsaechlich setzt. */
export type CookieNames = { cart: string; session: string; wishlist: string; locale: string; theme: string; notice: string; compare: string };

const COOKIE_ROWS = ["cart", "session", "wishlist", "locale", "theme", "notice", "compare"] as const;

export function CookieTable({ text, names }: { text: LegalText; names: CookieNames }) {
  return (
    <Table label={text("privacy.cookieTable.caption")}>
      <TableCaption className="sr-only">{text("privacy.cookieTable.caption")}</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>{text("privacy.cookieTable.name")}</TableHead>
          <TableHead>{text("privacy.cookieTable.purpose")}</TableHead>
          <TableHead>{text("privacy.cookieTable.duration")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {COOKIE_ROWS.map((row) => (
          <TableRow key={row}>
            <TableHead scope="row" className="h-auto py-3 align-top font-mono text-sm font-medium tracking-normal text-foreground normal-case">
              {names[row]}
            </TableHead>
            <TableCell className="min-w-56 align-top">{text(`privacy.cookieTable.${row}.purpose`)}</TableCell>
            <TableCell className="min-w-40 align-top text-muted-foreground">{text(`privacy.cookieTable.${row}.duration`)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** Lieferlaender aus settings.shop.shipToCountries, alphabetisch in der Sprache der Seite. */
export function CountryList({ facts, text, locale }: WidgetProps) {
  if (facts.shipToCountries.length === 0) {
    return <EmptyState title={text("shippingPayment.countries.emptyTitle")} description={text("shippingPayment.countries.emptyText")} />;
  }
  const countries = sortCountries(facts.shipToCountries, locale, countryName);
  return (
    <ul className="columns-2 gap-x-8 text-base text-foreground sm:columns-3 lg:columns-4">
      {countries.map((country) => (
        <li key={country.code} className="break-inside-avoid py-1">
          {country.name}
        </li>
      ))}
    </ul>
  );
}

function rateCountries(rate: LegalShippingRate, text: LegalText, locale: string): string {
  if (rate.allCountries) return text("shippingPayment.table.allCountries");
  return sortCountries(rate.countries, locale, countryName)
    .map((country) => country.name)
    .join(", ");
}

function rateWeight(rate: LegalShippingRate, text: LegalText, locale: string): string {
  const label = weightLabel(rate);
  switch (label.key) {
    case "weightAny":
      return text("shippingPayment.table.weightAny");
    case "weightUpTo":
      return text("shippingPayment.table.weightUpTo", { max: formatWeight(label.max, locale) });
    case "weightFrom":
      return text("shippingPayment.table.weightFrom", { min: formatWeight(label.min, locale) });
    case "weightRange":
      return text("shippingPayment.table.weightRange", { min: formatWeight(label.min, locale), max: formatWeight(label.max, locale) });
  }
}

function ratePrice(rate: LegalShippingRate, text: LegalText, locale: string): ReactNode {
  const price = rate.priceCents === 0 ? text("shippingPayment.table.free") : formatMoney(rate.priceCents, locale);
  const showFreeAbove = rate.freeAboveCents !== null && rate.priceCents > 0;
  return (
    <>
      <span className="font-medium whitespace-nowrap tabular-nums">{price}</span>
      {showFreeAbove ? (
        <span className="block text-sm text-muted-foreground">
          {text("shippingPayment.table.freeAbove", { amount: formatMoney(rate.freeAboveCents ?? 0, locale) })}
        </span>
      ) : null}
    </>
  );
}

function rateDelivery(rate: LegalShippingRate, text: LegalText): string {
  return rate.deliveryDaysMin === rate.deliveryDaysMax
    ? text("shippingPayment.table.days", { days: rate.deliveryDaysMin })
    : text("shippingPayment.table.daysRange", { min: rate.deliveryDaysMin, max: rate.deliveryDaysMax });
}

/** Versandtarife aus der Datenbank (nur aktive Tarife fuer Lieferlaender des Shops). */
export function RateTable({ facts, text, locale }: WidgetProps) {
  if (facts.rates.length === 0) {
    return <EmptyState title={text("shippingPayment.table.emptyTitle")} description={text("shippingPayment.table.emptyText")} />;
  }
  return (
    <Table label={text("shippingPayment.table.caption")}>
      <TableCaption className="sr-only">{text("shippingPayment.table.caption")}</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>{text("shippingPayment.table.method")}</TableHead>
          <TableHead>{text("shippingPayment.table.countries")}</TableHead>
          <TableHead>{text("shippingPayment.table.weight")}</TableHead>
          <TableHead align="right">{text("shippingPayment.table.price")}</TableHead>
          <TableHead>{text("shippingPayment.table.delivery")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {facts.rates.map((rate) => (
          <TableRow key={rate.id}>
            <TableHead scope="row" className="h-auto py-3 align-top text-sm font-medium tracking-normal whitespace-normal text-foreground normal-case">
              {rate.name}
            </TableHead>
            <TableCell className="min-w-48 align-top text-muted-foreground">{rateCountries(rate, text, locale)}</TableCell>
            <TableCell className="align-top whitespace-nowrap">{rateWeight(rate, text, locale)}</TableCell>
            <TableCell align="right" className="align-top">
              {ratePrice(rate, text, locale)}
            </TableCell>
            <TableCell className="align-top whitespace-nowrap">{rateDelivery(rate, text)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** Freitext aus den Einstellungen (settings.legal.extraImprint) - als reiner Text, kein HTML. */
export function ExtraImprint({ facts }: { facts: LegalFacts }) {
  return (
    <>
      {facts.extraImprint.map((paragraph, index) => (
        <p key={index} className="whitespace-pre-line">
          {paragraph}
        </p>
      ))}
    </>
  );
}
