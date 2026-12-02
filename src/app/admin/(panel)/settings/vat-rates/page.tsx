import type { Metadata } from "next";
import Link from "next/link";
import { countryLabel, formatDay, queryString, rate, todayIso } from "@/components/admin/finance/format";
import { bpToInput } from "@/components/admin/finance/inputs";
import { pageSettingsAccess } from "@/components/admin/finance/page-guard";
import { enumParam, first, isoParam, type SearchParams } from "@/components/admin/finance/params";
import { FilterBar, Section } from "@/components/admin/finance/parts";
import { SeedVatRatesForm, VatRateForm } from "@/components/admin/finance/settings-forms";
import { VAT_CLASS_LABELS } from "@/components/admin/finance/settings-labels";
import { SETTINGS_ROUTES, SettingsDenied, SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EU_COUNTRIES, isEuCountry } from "@/lib/countries";
import { getSettings } from "@/server/settings";
import { listVatRates, type VatRateRow } from "@/server/tax";
import { seedVatRatesAction, upsertVatRateAction } from "../actions";

export const metadata: Metadata = { title: "Einstellungen – Steuersätze" };
export const dynamic = "force-dynamic";

const BASE = SETTINGS_ROUTES.vatRates;
const CLASSES = ["standard", "reduced", "super_reduced", "zero"] as const;

type RowState = "current" | "future" | "superseded";

/** Je Land und Klasse gilt der juengste Satz, dessen Beginn nicht in der Zukunft liegt. */
function stateOf(row: VatRateRow, rows: VatRateRow[], today: string): RowState {
  if (row.validFrom > today) return "future";
  const newer = rows.some((other) => other.country === row.country && other.vatClass === row.vatClass && other.validFrom <= today && other.validFrom > row.validFrom);
  return newer ? "superseded" : "current";
}

const STATE_BADGE: Record<RowState, { tone: "success" | "info" | "neutral"; label: string }> = {
  current: { tone: "success", label: "Gilt aktuell" },
  future: { tone: "info", label: "Künftig" },
  superseded: { tone: "neutral", label: "Abgelöst" },
};

export default async function VatRatesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { canWrite } = await pageSettingsAccess();
  if (!canWrite) return <SettingsDenied active="vatRates" title="Steuersätze" />;
  const params = await searchParams;
  const today = todayIso();

  const rawCountry = first(params, "country")?.toUpperCase();
  const country = rawCountry && isEuCountry(rawCountry) ? rawCountry : undefined;
  // Vorbelegung des Formulars ueber "Bearbeiten" (?edit=LAND&class=...&from=...).
  const rawEdit = first(params, "edit")?.toUpperCase();
  const editCountry = rawEdit && isEuCountry(rawEdit) ? rawEdit : undefined;
  const editClass = enumParam(params, "class", CLASSES);
  const editFrom = isoParam(params, "from");

  const [allRows, settings] = await Promise.all([listVatRates(), getSettings()]);
  const rows = country ? allRows.filter((row) => row.country === country) : allRows;
  const editRow = editCountry && editClass && editFrom ? allRows.find((row) => row.country === editCountry && row.vatClass === editClass && row.validFrom === editFrom) : undefined;

  const countryOptions = EU_COUNTRIES.map((code) => ({ value: code, label: `${countryLabel(code)} (${code})` })).sort((a, b) => a.label.localeCompare(b.label, "de"));
  const classOptions = CLASSES.map((value) => ({ value, label: VAT_CLASS_LABELS[value] ?? value }));

  // Lieferlaender ohne aktuell gueltigen Normalsatz: dort scheitert die Steuerberechnung, sobald das Bestimmungsland zaehlt.
  const tableEmpty = allRows.length === 0;
  const missingStandard = tableEmpty
    ? []
    : settings.shop.shipToCountries
        .map((code) => code.toUpperCase())
        .filter((code) => !allRows.some((row) => row.country === code && row.vatClass === "standard" && row.validFrom <= today));

  return (
    <>
      <SettingsHeader
        active="vatRates"
        title="Steuersätze"
        description="Umsatzsteuersätze je EU-Staat und Steuerklasse. Sie bestimmen die IVA auf Verkäufe im Inland und – im OSS-Verfahren – in den Bestimmungsländern."
      />

      <Alert tone="warning" className="mb-6" title="Sätze vor dem Livegang und regelmäßig prüfen">
        Die mitgelieferte Tabelle stammt nicht aus einem amtlichen Abgleich. Sie sind als Verkäufer für die richtigen Sätze verantwortlich: Bitte
        gleichen Sie die Sätze Ihrer Lieferländer vor dem ersten Verkauf und danach mindestens einmal jährlich mit der Datenbank „Taxes in Europe“
        der Europäischen Kommission bzw. mit Ihrer Steuerberatung ab. Welche Produkte in eine ermäßigte Klasse fallen, ist je Land unterschiedlich
        geregelt.
      </Alert>

      {tableEmpty ? (
        <Alert tone="info" className="mb-6" title="Es gilt die eingebaute Tabelle">
          <p>
            In der Datenbank sind noch keine Sätze gepflegt; der Shop rechnet deshalb mit der eingebauten Tabelle. Übernehmen Sie sie in die
            Datenbank, um die Sätze hier einzusehen und zu ändern. Sobald Sätze in der Datenbank stehen, gilt ausschließlich die Datenbank.
          </p>
          <div className="mt-3">
            <SeedVatRatesForm action={seedVatRatesAction} label="Eingebaute Tabelle übernehmen" />
          </div>
        </Alert>
      ) : null}

      {missingStandard.length > 0 ? (
        <Alert tone="danger" className="mb-6" title="Für Lieferländer fehlt ein gültiger Normalsatz">
          <p>
            Ohne Normalsatz kann für Bestellungen in diese Länder keine Steuer berechnet werden, sobald die IVA des Bestimmungslands gilt:{" "}
            {missingStandard.map((code) => countryLabel(code)).join(", ")}.
          </p>
          <div className="mt-3">
            <SeedVatRatesForm action={seedVatRatesAction} label="Fehlende Einträge aus der eingebauten Tabelle ergänzen" />
          </div>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-8">
        <Section
          title={editRow ? "Satz bearbeiten" : "Satz anlegen oder ändern"}
          actions={
            editRow ? (
              <Link href={`${BASE}${queryString({ country })}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                Bearbeiten beenden
              </Link>
            ) : undefined
          }
        >
          <SettingsPanel>
            <VatRateForm
              key={editRow ? `${editRow.country}-${editRow.vatClass}-${editRow.validFrom}` : `new-${country ?? ""}`}
              action={upsertVatRateAction}
              editing={editRow !== undefined}
              countries={countryOptions}
              classes={classOptions}
              values={
                editRow
                  ? { country: editRow.country, vatClass: editRow.vatClass, rate: bpToInput(editRow.rateBp), validFrom: editRow.validFrom }
                  : { country: country ?? "", vatClass: "standard", rate: "", validFrom: today }
              }
            />
          </SettingsPanel>
        </Section>

        <Section title="Gepflegte Sätze" description="Je Land und Klasse gilt der jüngste Satz, dessen Beginn erreicht ist. Die Klasse „Nullsatz“ hat immer 0 % und braucht keinen Eintrag.">
          <FilterBar action={BASE} label="Sätze filtern" submitLabel="Anzeigen" resetHref={country ? BASE : undefined} className="mb-0">
            <Field label="Land">
              <Select name="country" defaultValue={country ?? ""} placeholder="Alle Länder" options={countryOptions} />
            </Field>
          </FilterBar>

          {rows.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-5 py-10 text-center text-sm text-muted-foreground">
              {tableEmpty ? "Noch keine Sätze in der Datenbank." : `Für ${country ? countryLabel(country) : "diese Auswahl"} sind keine Sätze gepflegt.`}
            </p>
          ) : (
            <Table label="Gepflegte Steuersätze">
              <TableHeader>
                <TableRow>
                  <TableHead>Land</TableHead>
                  <TableHead>Steuerklasse</TableHead>
                  <TableHead align="right">Satz</TableHead>
                  <TableHead>Gültig ab</TableHead>
                  <TableHead>Stand</TableHead>
                  <TableHead>
                    <span className="sr-only">Aktionen</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const state = stateOf(row, allRows, today);
                  const badge = STATE_BADGE[state];
                  return (
                    <TableRow key={`${row.country}-${row.vatClass}-${row.validFrom}`} className={state === "superseded" ? "text-muted-foreground" : undefined}>
                      <TableCell className="font-medium whitespace-nowrap">
                        {countryLabel(row.country)} <span className="font-mono text-xs text-muted-foreground">{row.country}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{VAT_CLASS_LABELS[row.vatClass] ?? row.vatClass}</TableCell>
                      <TableCell align="right" className="font-semibold whitespace-nowrap tabular-nums">
                        {rate(row.rateBp)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">{formatDay(row.validFrom)}</TableCell>
                      <TableCell>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </TableCell>
                      <TableCell align="right">
                        <Link
                          href={`${BASE}${queryString({ country, edit: row.country, class: row.vatClass, from: row.validFrom })}`}
                          className={buttonVariants({ variant: "ghost", size: "sm" })}
                          aria-label={`Satz ${countryLabel(row.country)}, ${VAT_CLASS_LABELS[row.vatClass] ?? row.vatClass}, gültig ab ${formatDay(row.validFrom)} bearbeiten`}
                        >
                          Bearbeiten
                        </Link>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Section>
      </div>
    </>
  );
}
