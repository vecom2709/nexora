import type { Metadata } from "next";
import { NotebookText } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { PeriodPresets, REPORT_ROUTES, ReportsNav } from "@/components/admin/finance/finance-nav";
import {
  TAX_TREATMENT_LABELS,
  countryLabel,
  formatDay,
  isoToDate,
  labelOf,
  lastDayOfMonth,
  money,
  queryString,
  rate,
  todayIso,
} from "@/components/admin/finance/format";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { periodParam, type SearchParams } from "@/components/admin/finance/params";
import { Amount, DownloadLink, FilterBar, HelpDetails } from "@/components/admin/finance/parts";
import { Alert } from "@/components/ui/alert";
import { Stat } from "@/components/ui/data-display";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getCorrispettiviRegister } from "@/server/accounting";

export const metadata: Metadata = { title: "Corrispettivi-Register" };
export const dynamic = "force-dynamic";

const BASE = REPORT_ROUTES.corrispettivi;

export default async function CorrispettiviPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await pageAccess(["reports.read", "finance.read"]);
  if (!access.ok) return <NoAccess />;
  const params = await searchParams;
  const today = todayIso();
  const period = periodParam(params, { from: `${today.slice(0, 8)}01`, to: lastDayOfMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7))) });
  const register = await getCorrispettiviRegister(isoToDate(period.from), isoToDate(period.to));
  const days = new Set(register.rows.map((row) => row.date)).size;

  return (
    <>
      <AdminPageHeader
        title="Corrispettivi-Register"
        description="Tagessummen der Verkäufe an Privatkunden ohne Rechnung (Zahlungsbelege) je Steuerbehandlung und Steuersatz, einschließlich der Erstattungen zu solchen Belegen."
        breadcrumbs={[{ label: "Auswertungen", href: REPORT_ROUTES.overview }, { label: "Corrispettivi" }]}
        actions={<DownloadLink href={`${REPORT_ROUTES.exportCsv("corrispettivi")}${queryString({ from: period.from, to: period.to })}`}>CSV-Export</DownloadLink>}
      />
      <ReportsNav active="corrispettivi" />

      <PeriodPresets base={BASE} today={today} active={period} />
      <FilterBar action={BASE} label="Zeitraum wählen" submitLabel="Anzeigen" resetHref={BASE}>
        <Field label="Von">
          <Input type="date" name="from" defaultValue={period.from} />
        </Field>
        <Field label="Bis">
          <Input type="date" name="to" defaultValue={period.to} />
        </Field>
      </FilterBar>

      {period.invalid ? (
        <Alert tone="warning" className="mb-6">
          Der angegebene Zeitraum ist ungültig (Startdatum nach Enddatum oder kein Datum) – angezeigt wird der laufende Monat.
        </Alert>
      ) : null}

      {register.rows.length === 0 ? (
        <EmptyState
          icon={<NotebookText />}
          title="Keine Corrispettivi im Zeitraum"
          description={`Zwischen ${formatDay(period.from)} und ${formatDay(period.to)} wurden keine Zahlungsbelege für Privatkunden ausgestellt.`}
        />
      ) : (
        <>
          <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Tageseinnahmen brutto" value={money(register.totalGrossCents)} hint="Nach Erstattungen" />
            <Stat label="Bemessungsgrundlage" value={money(register.totalNetCents)} hint="Netto" />
            <Stat label="Enthaltene IVA" value={money(register.totalVatCents)} />
            <Stat label="Tage mit Umsatz" value={String(days)} hint={`${formatDay(period.from)} – ${formatDay(period.to)}`} />
          </div>

          <Table label="Corrispettivi je Tag und Steuersatz">
            <TableHeader>
              <TableRow>
                <TableHead>Datum</TableHead>
                <TableHead>Steuerbehandlung</TableHead>
                <TableHead>IVA-Land</TableHead>
                <TableHead align="right">Satz</TableHead>
                <TableHead align="right">Einnahmen brutto</TableHead>
                <TableHead align="right">Erstattungen</TableHead>
                <TableHead align="right">Netto</TableHead>
                <TableHead align="right">IVA</TableHead>
                <TableHead align="right">Tagessumme</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {register.rows.map((row) => (
                <TableRow key={`${row.date}-${row.taxTreatment}-${row.country}-${row.rateBp}`}>
                  <TableCell className="whitespace-nowrap tabular-nums">{formatDay(row.date)}</TableCell>
                  <TableCell className="whitespace-nowrap">{labelOf(TAX_TREATMENT_LABELS, row.taxTreatment)}</TableCell>
                  <TableCell className="whitespace-nowrap">{countryLabel(row.country)}</TableCell>
                  <TableCell align="right" className="whitespace-nowrap tabular-nums">
                    {rate(row.rateBp)}
                  </TableCell>
                  <TableCell align="right">
                    <Amount cents={row.salesGrossCents} />
                  </TableCell>
                  <TableCell align="right">
                    <Amount cents={-row.refundsGrossCents} />
                  </TableCell>
                  <TableCell align="right">
                    <Amount cents={row.netCents} />
                  </TableCell>
                  <TableCell align="right">
                    <Amount cents={row.vatCents} />
                  </TableCell>
                  <TableCell align="right">
                    <Amount cents={row.grossCents} emphasize />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableHead scope="row" colSpan={6}>
                  Summe
                </TableHead>
                <TableCell align="right">
                  <Amount cents={register.totalNetCents} emphasize />
                </TableCell>
                <TableCell align="right">
                  <Amount cents={register.totalVatCents} emphasize />
                </TableCell>
                <TableCell align="right">
                  <Amount cents={register.totalGrossCents} emphasize />
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </>
      )}

      <HelpDetails summary="Wozu dient das Register?" className="mt-6">
        <p>
          Der Versandhandel an Privatkunden ist in Italien von der Rechnungs- und von der Belegpflicht (scontrino / documento commerciale) befreit,
          solange der Kunde keine Rechnung verlangt. Die Einnahmen sind stattdessen als <strong>Tagessummen im Registro dei corrispettivi</strong>{" "}
          festzuhalten. Diese Auswertung liefert die Tagessummen je Steuersatz; Verkäufe mit Rechnung (z. B. an Unternehmen) sind hier nicht
          enthalten – sie stehen unter „Rechnungen“.
        </p>
        <p>
          Zeilen mit der Steuerbehandlung „OSS“ enthalten die IVA des Bestimmungslands und gehören zusätzlich in die OSS-Quartalsmeldung. Den
          CSV-Export können Sie Ihrer Steuerberatung übergeben.
        </p>
      </HelpDetails>
    </>
  );
}
