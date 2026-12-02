import type { Metadata } from "next";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { REPORT_ROUTES, ReportsNav } from "@/components/admin/finance/finance-nav";
import { currentYear, isoToDate, money, periodLabel, queryString, rate } from "@/components/admin/finance/format";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { enumParam, yearParam, type SearchParams } from "@/components/admin/finance/params";
import { Amount, DownloadLink, FilterBar, HelpDetails, Section } from "@/components/admin/finance/parts";
import { RegimeNotice, yearOptions } from "@/components/admin/finance/report-parts";
import { BarChart } from "@/components/ui/chart";
import { Stat } from "@/components/ui/data-display";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getVatSummary } from "@/server/accounting";

export const metadata: Metadata = { title: "IVA-Übersicht" };
export const dynamic = "force-dynamic";

const BASE = REPORT_ROUTES.iva;
const VIEWS = ["month", "quarter"] as const;

export default async function VatSummaryPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await pageAccess(["reports.read", "finance.read"]);
  if (!access.ok) return <NoAccess />;
  const params = await searchParams;
  const thisYear = currentYear();
  const year = yearParam(params, thisYear);
  const view = enumParam(params, "view", VIEWS) ?? "month";
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const summary = await getVatSummary(isoToDate(from), isoToDate(to));
  const periods = view === "quarter" ? summary.quarters : summary.months;
  const hasData =
    summary.debitCents !== 0 ||
    summary.creditCents !== 0 ||
    summary.foreignVatCents !== 0 ||
    summary.reverseChargeNetCents !== 0 ||
    summary.ossNetCents !== 0;

  return (
    <>
      <AdminPageHeader
        title="IVA-Übersicht"
        description="IVA a debito aus Inlandsumsätzen (nach Gutschriften), IVA a credito aus Ausgaben und Eingangskosten sowie der Saldo – als Vorbereitung der periodischen Liquidazione IVA."
        breadcrumbs={[{ label: "Auswertungen", href: REPORT_ROUTES.overview }, { label: "IVA-Übersicht" }]}
        actions={<DownloadLink href={`${REPORT_ROUTES.exportCsv("iva")}${queryString({ year })}`}>CSV-Export</DownloadLink>}
      />
      <ReportsNav active="iva" />

      <RegimeNotice regime={summary.regime} relevant={summary.applicable}>
        {summary.applicable
          ? "Im Regime ordinario wird die IVA monatlich oder – bei kleinem Umsatz auf Antrag – vierteljährlich abgerechnet. Wählen Sie unten die passende Ansicht."
          : "Im Regime forfettario wird keine IVA ausgewiesen und keine Vorsteuer abgezogen; es gibt keine Liquidazione IVA. Die Zahlen unten zeigen lediglich, was im Regime ordinario anfiele."}
      </RegimeNotice>

      <FilterBar action={BASE} label="Jahr und Ansicht wählen" submitLabel="Anzeigen">
        <Field label="Jahr">
          <Select name="year" defaultValue={String(year)} options={yearOptions(thisYear, year)} />
        </Field>
        <Field label="Abrechnungszeitraum">
          <Select
            name="view"
            defaultValue={view}
            options={[
              { value: "month", label: "Monatlich" },
              { value: "quarter", label: "Vierteljährlich" },
            ]}
          />
        </Field>
      </FilterBar>

      <div className="flex flex-col gap-8">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label={`IVA a debito ${year}`} value={money(summary.debitCents)} hint="Aus Inlandsumsätzen, nach Gutschriften" />
          <Stat label={`IVA a credito ${year}`} value={money(summary.creditCents)} hint="Italienische Vorsteuer aus Kosten und Ausgaben" />
          {summary.foreignVatCents !== 0 ? (
            <Stat
              label="IVA estera (nicht abziehbar)"
              value={money(summary.foreignVatCents)}
              hint="Ausländische Umsatzsteuer auf Eingangsbelegen – nur nachrichtlich, nicht in der Liquidation"
            />
          ) : null}
          <Stat
            label={summary.balanceCents >= 0 ? "Saldo: Zahllast" : "Saldo: Guthaben"}
            value={<span className={summary.balanceCents > 0 ? "text-danger" : undefined}>{money(Math.abs(summary.balanceCents))}</span>}
            hint="Debito abzüglich Credito"
          />
          <Stat
            label="Nicht in der Liquidation"
            value={money(summary.ossNetCents + summary.reverseChargeNetCents)}
            hint={`Netto: OSS ${money(summary.ossNetCents)} · Reverse Charge ${money(summary.reverseChargeNetCents)}`}
          />
        </div>

        {!hasData ? (
          <p className="rounded-xl border border-dashed border-border px-5 py-10 text-center text-sm text-muted-foreground">
            Für {year} sind weder IVA-pflichtige Umsätze noch Kosten mit ausgewiesener IVA gebucht.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <Section title="IVA a debito je Steuersatz" description="Inlandsumsätze mit italienischer IVA.">
                <Table label="IVA a debito je Steuersatz">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Steuersatz</TableHead>
                      <TableHead align="right">Bemessungsgrundlage</TableHead>
                      <TableHead align="right">IVA</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {summary.debitByRate.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={3} className="py-6 text-center text-muted-foreground">
                          Keine Inlandsumsätze mit IVA im Jahr {year}.
                        </TableCell>
                      </TableRow>
                    ) : null}
                    {summary.debitByRate.map((row) => (
                      <TableRow key={row.rateBp}>
                        <TableCell className="tabular-nums">{rate(row.rateBp)}</TableCell>
                        <TableCell align="right">
                          <Amount cents={row.netCents} />
                        </TableCell>
                        <TableCell align="right">
                          <Amount cents={row.vatCents} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableHead scope="row" colSpan={2}>
                        IVA a debito
                      </TableHead>
                      <TableCell align="right">
                        <Amount cents={summary.debitCents} emphasize />
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              </Section>

              <div className="rounded-xl border border-border bg-surface p-5 shadow-xs">
                <BarChart
                  title={view === "quarter" ? "Saldo je Quartal" : "Saldo je Monat"}
                  description="Positiv = Zahllast, negativ = Guthaben (rot dargestellt)."
                  data={periods.map((p) => ({ label: periodLabel(p.period), value: p.balanceCents }))}
                  formatValue={money}
                  labelHeader={view === "quarter" ? "Quartal" : "Monat"}
                  valueHeader="Saldo"
                  tableLabel="Daten als Tabelle anzeigen"
                  emptyLabel="Keine Daten"
                />
              </div>
            </div>

            <Section title={view === "quarter" ? "Abrechnung je Quartal" : "Abrechnung je Monat"}>
              <Table label={view === "quarter" ? "IVA je Quartal" : "IVA je Monat"}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{view === "quarter" ? "Quartal" : "Monat"}</TableHead>
                    <TableHead align="right">IVA a debito</TableHead>
                    <TableHead align="right">IVA a credito</TableHead>
                    <TableHead align="right">Saldo</TableHead>
                    <TableHead>Ergebnis</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {periods.map((p) => (
                    <TableRow key={p.period}>
                      <TableHead scope="row" className="normal-case">
                        {periodLabel(p.period)}
                      </TableHead>
                      <TableCell align="right">
                        <Amount cents={p.debitCents} />
                      </TableCell>
                      <TableCell align="right">
                        <Amount cents={p.creditCents} />
                      </TableCell>
                      <TableCell align="right">
                        <Amount cents={p.balanceCents} emphasize />
                      </TableCell>
                      <TableCell className="text-muted-foreground">{p.balanceCents > 0 ? "Zahllast" : p.balanceCents < 0 ? "Guthaben" : "–"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableHead scope="row">Jahr {year}</TableHead>
                    <TableCell align="right">
                      <Amount cents={summary.debitCents} emphasize />
                    </TableCell>
                    <TableCell align="right">
                      <Amount cents={summary.creditCents} emphasize />
                    </TableCell>
                    <TableCell align="right">
                      <Amount cents={summary.balanceCents} emphasize />
                    </TableCell>
                    <TableCell className="text-muted-foreground">{summary.balanceCents > 0 ? "Zahllast" : summary.balanceCents < 0 ? "Guthaben" : "–"}</TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </Section>
          </>
        )}

        <HelpDetails summary="Was die Übersicht nicht abbildet">
          <p>
            Die Übersicht rechnet je Zeitraum getrennt. <strong>Nicht berücksichtigt</strong> sind der Vortrag eines Guthabens in den nächsten
            Zeitraum, der Zinszuschlag von 1 % bei vierteljährlicher Abrechnung, die Vorauszahlung im Dezember (acconto IVA) sowie Vorsteuer, die
            nur teilweise oder gar nicht abziehbar ist. Ausländische Umsatzsteuer auf Eingangsbelegen (Lieferantenland außerhalb Italiens) wird
            nicht als IVA a credito gezählt, sondern nur nachrichtlich ausgewiesen; ohne Landesangabe gilt der Lieferant als inländisch. Umsätze im OSS-Verfahren und innergemeinschaftliche Lieferungen mit Reverse Charge lösen keine
            italienische IVA aus und stehen deshalb nur nachrichtlich in der Kennzahl „Nicht in der Liquidation“.
          </p>
          <p>Die verbindliche Liquidazione und die Zahlung per F24 erstellt Ihre Steuerberatung; der CSV-Export liefert dafür die Grundlage.</p>
        </HelpDetails>
      </div>
    </>
  );
}
