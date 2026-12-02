import type { Metadata } from "next";
import { Globe } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { REPORT_ROUTES, ReportsNav } from "@/components/admin/finance/finance-nav";
import { countryLabel, currentQuarter, currentYear, formatDay, lastDayOfMonth, money, queryString, rate } from "@/components/admin/finance/format";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { intParam, yearParam, type SearchParams } from "@/components/admin/finance/params";
import { Amount, DownloadLink, FilterBar, HelpDetails } from "@/components/admin/finance/parts";
import { RegimeNotice, yearOptions } from "@/components/admin/finance/report-parts";
import { Stat } from "@/components/ui/data-display";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getOssReport } from "@/server/accounting";
import { getSettings } from "@/server/settings";

export const metadata: Metadata = { title: "OSS-Quartalsmeldung" };
export const dynamic = "force-dynamic";

const BASE = REPORT_ROUTES.oss;

/** Abgabefrist: letzter Tag des Monats nach Quartalsende. */
function dueDate(year: number, quarter: number): string {
  return quarter === 4 ? lastDayOfMonth(year + 1, 1) : lastDayOfMonth(year, quarter * 3 + 1);
}

export default async function OssReportPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await pageAccess(["reports.read", "finance.read"]);
  if (!access.ok) return <NoAccess />;
  const params = await searchParams;
  const thisYear = currentYear();
  const year = yearParam(params, thisYear);
  const quarter = intParam(params, "quarter", 1, 4) ?? currentQuarter();
  const [report, settings] = await Promise.all([getOssReport(year, quarter), getSettings()]);
  const countries = new Set(report.rows.map((row) => row.country)).size;

  return (
    <>
      <AdminPageHeader
        title="OSS-Quartalsmeldung"
        description="Fernverkäufe an Privatkunden in anderen EU-Staaten je Bestimmungsland und Steuersatz, abzüglich der im Quartal ausgestellten Gutschriften."
        breadcrumbs={[{ label: "Auswertungen", href: REPORT_ROUTES.overview }, { label: "OSS-Meldung" }]}
        actions={<DownloadLink href={`${REPORT_ROUTES.exportCsv("oss")}${queryString({ year, quarter })}`}>CSV-Export</DownloadLink>}
      />
      <ReportsNav active="oss" />

      <RegimeNotice regime={settings.tax.regime} relevant={settings.tax.ossRegistered || report.rows.length > 0}>
        {settings.tax.ossRegistered
          ? "Die OSS-Registrierung ist hinterlegt. Die Meldung ist auch dann abzugeben, wenn im Quartal keine Umsätze angefallen sind (Nullmeldung)."
          : report.rows.length > 0
            ? "Es gibt OSS-Umsätze, obwohl in den Einstellungen keine OSS-Registrierung hinterlegt ist – die Fernverkaufsschwelle wurde überschritten. Bitte die Registrierung veranlassen (siehe Übersicht)."
            : "Ohne OSS-Registrierung und unterhalb der Fernverkaufsschwelle entstehen keine OSS-Umsätze; die Meldung ist dann nicht abzugeben. Die OSS-Regelung gilt unabhängig vom Steuerregime."}
      </RegimeNotice>

      <FilterBar action={BASE} label="Quartal wählen" submitLabel="Anzeigen">
        <Field label="Jahr">
          <Select name="year" defaultValue={String(year)} options={yearOptions(thisYear, year)} />
        </Field>
        <Field label="Quartal">
          <Select
            name="quarter"
            defaultValue={String(quarter)}
            options={[1, 2, 3, 4].map((q) => ({ value: String(q), label: `Q${q} (${["Jan – Mär", "Apr – Jun", "Jul – Sep", "Okt – Dez"][q - 1]})` }))}
          />
        </Field>
      </FilterBar>

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Zeitraum" value={`Q${quarter} ${year}`} hint={`${formatDay(report.from)} – ${formatDay(report.to)}`} />
        <Stat label="Bemessungsgrundlage" value={money(report.totalNetCents)} hint="Netto, alle Bestimmungsländer" />
        <Stat label="Geschuldete IVA" value={money(report.totalVatCents)} hint={countries === 1 ? "1 Bestimmungsland" : `${countries} Bestimmungsländer`} />
        <Stat label="Abgabe und Zahlung bis" value={formatDay(dueDate(year, quarter))} hint="Letzter Tag des Folgemonats" />
      </div>

      {report.rows.length === 0 ? (
        <EmptyState
          icon={<Globe />}
          title={`Keine OSS-Umsätze in Q${quarter} ${year}`}
          description="In diesem Quartal wurden keine Fernverkäufe mit der IVA eines anderen EU-Staats gebucht."
        />
      ) : (
        <Table label={`OSS-Meldung Q${quarter} ${year} je Land und Steuersatz`}>
          <TableHeader>
            <TableRow>
              <TableHead>Bestimmungsland</TableHead>
              <TableHead>OSS-Code</TableHead>
              <TableHead align="right">Steuersatz</TableHead>
              <TableHead align="right">Bemessungsgrundlage</TableHead>
              <TableHead align="right">IVA</TableHead>
              <TableHead align="right">Brutto</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.rows.map((row) => (
              <TableRow key={`${row.country}-${row.rateBp}`}>
                <TableCell className="font-medium">{countryLabel(row.country)}</TableCell>
                <TableCell className="font-mono text-xs">{row.ossCountryCode}</TableCell>
                <TableCell align="right" className="whitespace-nowrap tabular-nums">
                  {rate(row.rateBp)}
                </TableCell>
                <TableCell align="right">
                  <Amount cents={row.netCents} />
                </TableCell>
                <TableCell align="right">
                  <Amount cents={row.vatCents} emphasize />
                </TableCell>
                <TableCell align="right">
                  <Amount cents={row.grossCents} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableHead scope="row" colSpan={3}>
                Summe
              </TableHead>
              <TableCell align="right">
                <Amount cents={report.totalNetCents} emphasize />
              </TableCell>
              <TableCell align="right">
                <Amount cents={report.totalVatCents} emphasize />
              </TableCell>
              <TableCell align="right">
                <Amount cents={report.totalNetCents + report.totalVatCents} emphasize />
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      )}

      <HelpDetails summary="So geben Sie die OSS-Meldung ab" className="mt-6">
        <p>
          Die Erklärung wird im Portal der Agenzia delle Entrate unter <strong>„Regimi IVA mini one stop shop, one stop shop e import one stop shop
          (OSS e IOSS)“</strong> abgegeben und dort auch bezahlt – nicht über diesen Shop. Tragen Sie je Bestimmungsland und Steuersatz die
          Bemessungsgrundlage und die IVA aus der Tabelle ein; Griechenland wird mit dem Code „EL“ geführt.
        </p>
        <p>
          <strong>Frist:</strong> bis zum letzten Tag des Monats nach Quartalsende, auch als Nullmeldung. Korrekturen früherer Quartale (z. B.
          spätere Gutschriften) werden in einer folgenden Meldung berücksichtigt; diese Auswertung verrechnet Gutschriften in dem Quartal, in dem
          sie ausgestellt wurden. Bitte stimmen Sie die Behandlung von Korrekturen mit der Steuerberatung ab.
        </p>
      </HelpDetails>
    </>
  );
}
