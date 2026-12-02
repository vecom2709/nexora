import type { Metadata } from "next";
import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { REPORT_ROUTES, ReportsNav } from "@/components/admin/finance/finance-nav";
import { currentYear, money, periodLabel, queryString, rate, ratio } from "@/components/admin/finance/format";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { yearParam, type SearchParams } from "@/components/admin/finance/params";
import { Amount, DownloadLink, FilterBar, HelpDetails, Meter, Section } from "@/components/admin/finance/parts";
import { RegimeNotice, yearOptions } from "@/components/admin/finance/report-parts";
import { Alert, type AlertTone } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { LineChart } from "@/components/ui/chart";
import { DataList, Stat } from "@/components/ui/data-display";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import type { Tone } from "@/lib/ui/status";
import { getForfettarioOverview, type ForfettarioWarningLevel } from "@/server/accounting";

export const metadata: Metadata = { title: "Forfettario-Übersicht" };
export const dynamic = "force-dynamic";

const BASE = REPORT_ROUTES.forfettario;

const LEVELS: Record<ForfettarioWarningLevel, { tone: Tone; alert: AlertTone; badge: string; title: string; text: string }> = {
  ok: {
    tone: "success",
    alert: "success",
    badge: "Im Rahmen",
    title: "Die Einnahmen liegen deutlich unter der Grenze",
    text: "Es besteht kein Handlungsbedarf. Ab 80 % der Grenze warnt diese Übersicht.",
  },
  warning: {
    tone: "warning",
    alert: "warning",
    badge: "Warnstufe: ab 80 %",
    title: "Die Einnahmen nähern sich der Umsatzgrenze",
    text: "Wird die Grenze im Jahr überschritten, endet das Regime forfettario mit Ablauf des Jahres – ab dem Folgejahr gilt das Regime ordinario mit IVA-Ausweis. Planen Sie den Wechsel jetzt mit der Steuerberatung (Preise, Rechnungsstellung, Buchhaltung).",
  },
  limit_exceeded: {
    tone: "danger",
    alert: "danger",
    badge: "Grenze überschritten",
    title: "Die Umsatzgrenze ist überschritten – Austritt ab dem Folgejahr",
    text: "Das Regime forfettario gilt noch bis zum Jahresende; ab dem 1. Januar des Folgejahres ist das Regime ordinario anzuwenden. Stellen Sie das Regime zum Jahreswechsel in den Einstellungen um und stimmen Sie den Übergang mit der Steuerberatung ab.",
  },
  immediate_exit: {
    tone: "danger",
    alert: "danger",
    badge: "Sofortiger Austritt",
    title: "100.000 € überschritten – das Regime forfettario endet sofort",
    text: "Ab dem Umsatz, mit dem 100.000 € überschritten wurden, ist IVA auszuweisen und das Regime ordinario anzuwenden – noch im laufenden Jahr. Bitte umgehend die Steuerberatung einschalten und das Regime in den Einstellungen umstellen.",
  },
};

export default async function ForfettarioPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await pageAccess(["reports.read", "finance.read"]);
  if (!access.ok) return <NoAccess />;
  const params = await searchParams;
  const thisYear = currentYear();
  const year = yearParam(params, thisYear);
  const overview = await getForfettarioOverview(year);
  const level = LEVELS[overview.warningLevel];
  const relevant = overview.regime === "forfettario";
  const taxBaseAfterInps = Math.max(0, overview.taxableIncomeCents - overview.estimatedInpsCents);
  const estimatedBurden = overview.estimatedInpsCents + overview.estimatedSubstituteTaxCents + overview.bolloCents;

  return (
    <>
      <AdminPageHeader
        title="Forfettario-Übersicht"
        description="Auslastung der Umsatzgrenze nach dem Kassenprinzip (vereinnahmt abzüglich erstattet) und eine Schätzung der Abgaben."
        breadcrumbs={[{ label: "Auswertungen", href: REPORT_ROUTES.overview }, { label: "Forfettario" }]}
        actions={<DownloadLink href={`${REPORT_ROUTES.exportCsv("forfettario")}${queryString({ year })}`}>CSV-Export</DownloadLink>}
      />
      <ReportsNav active="forfettario" />

      <RegimeNotice regime={overview.regime} relevant={relevant}>
        {relevant
          ? "Die Übersicht verwendet die Parameter aus den Einstellungen (Umsatzgrenze, Rentabilitätskoeffizient, Steuersatz, INPS-Satz)."
          : "Im Regime ordinario gibt es weder Umsatzgrenze noch Imposta sostitutiva. Die Zahlen zeigen, wie das Jahr im Regime forfettario aussähe."}
      </RegimeNotice>

      <FilterBar action={BASE} label="Jahr wählen" submitLabel="Anzeigen">
        <Field label="Jahr">
          <Select name="year" defaultValue={String(year)} options={yearOptions(thisYear, year)} />
        </Field>
      </FilterBar>

      <div className="flex flex-col gap-8">
        <section aria-labelledby="limit-title" className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 id="limit-title" className="text-base font-semibold text-foreground">
              Umsatzgrenze {year}
            </h2>
            <Badge tone={level.tone}>{level.badge}</Badge>
          </div>
          <Meter
            label="Auslastung der Umsatzgrenze"
            valueBp={overview.utilizationBp}
            tone={level.tone}
            valueText={`${money(overview.revenueCents)} von ${money(overview.limitCents)} (${rate(overview.utilizationBp)})`}
            markers={[{ atBp: 8000, label: "Warnstufe" }]}
          />
          <Alert tone={level.alert} title={level.title}>
            {level.text}
          </Alert>
          <DataList
            layout="grid"
            items={[
              { label: "Vereinnahmt", value: <Amount cents={overview.collectedCents} /> },
              { label: "Erstattet", value: <Amount cents={-overview.refundedCents} /> },
              { label: "Einnahmen (Kassenprinzip)", value: <Amount cents={overview.revenueCents} emphasize /> },
              { label: "Verbleibend bis zur Grenze", value: <Amount cents={overview.remainingCents} /> },
              { label: "Umsatzgrenze", value: <Amount cents={overview.limitCents} /> },
              { label: "Schwelle für sofortigen Austritt", value: <Amount cents={overview.immediateExitThresholdCents} /> },
            ]}
          />
        </section>

        <Section
          title={
            <span className="flex flex-wrap items-center gap-3">
              Abgaben {year}
              <Badge tone="warning">Schätzung</Badge>
            </span>
          }
          description="Überschlägige Rechnung zur Liquiditätsplanung – keine Steuerberechnung."
        >
          <Alert tone="warning" title="Alle Werte in diesem Abschnitt sind Schätzungen">
            Die Rechnung nimmt an, dass die INPS-Beiträge allein prozentual vom pauschal ermittelten Einkommen anfallen und im selben Jahr abziehbar
            sind. Tatsächlich gelten in der Gestione Commercianti Mindestbeiträge, Beitragsbemessungsgrenzen und ggf. eine Ermäßigung um 35 %;
            abziehbar sind die im Jahr <em>gezahlten</em> Beiträge. Vorauszahlungen (acconti) sind nicht berücksichtigt. Verbindlich ist allein die
            Berechnung Ihrer Steuerberatung.
          </Alert>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat
              label="Pauschales Einkommen"
              value={money(overview.taxableIncomeCents)}
              hint={`Einnahmen × Rentabilitätskoeffizient ${rate(overview.coefficientBp)}`}
            />
            <Stat label="INPS-Beiträge (geschätzt)" value={`≈ ${money(overview.estimatedInpsCents)}`} hint={`${rate(overview.inpsRateBp)} des pauschalen Einkommens`} />
            <Stat
              label="Imposta sostitutiva (geschätzt)"
              value={`≈ ${money(overview.estimatedSubstituteTaxCents)}`}
              hint={`${rate(overview.substituteTaxBp)} auf ${money(taxBaseAfterInps)} (Einkommen nach INPS)`}
            />
            <Stat
              label="Abgaben gesamt (geschätzt)"
              value={`≈ ${money(estimatedBurden)}`}
              hint={`${ratio(estimatedBurden, overview.revenueCents)} der Einnahmen, einschließlich Imposta di bollo`}
            />
          </div>
          <DataList
            className="rounded-xl border border-border bg-surface px-5 shadow-xs"
            items={[
              {
                label: "Imposta di bollo auf ausgestellte Dokumente",
                value: (
                  <span>
                    <Amount cents={overview.bolloCents} /> <span className="text-muted-foreground">({overview.bolloDocuments} {overview.bolloDocuments === 1 ? "Dokument" : "Dokumente"})</span>
                  </span>
                ),
              },
              {
                label: "Parameter der Schätzung",
                value: (
                  <Link href={`${ADMIN_ROUTES.settings}/tax`} className="text-accent underline-offset-4 hover:underline">
                    In den Einstellungen ändern
                  </Link>
                ),
              },
            ]}
          />
        </Section>

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <div className="rounded-xl border border-border bg-surface p-5 shadow-xs">
            <LineChart
              title="Einnahmen kumuliert"
              description={`Aufgelaufene Einnahmen ${year}; die Grenze liegt bei ${money(overview.limitCents)}.`}
              data={overview.months.map((m) => ({ label: periodLabel(m.period), value: m.cumulativeCents }))}
              formatValue={money}
              labelHeader="Monat"
              valueHeader="Kumuliert"
              tableLabel="Daten als Tabelle anzeigen"
              emptyLabel="Keine Daten"
            />
          </div>
          <Section title="Einnahmen je Monat">
            <Table label="Einnahmen je Monat">
              <TableHeader>
                <TableRow>
                  <TableHead>Monat</TableHead>
                  <TableHead align="right">Einnahmen</TableHead>
                  <TableHead align="right">Kumuliert</TableHead>
                  <TableHead align="right">Auslastung</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {overview.months.map((m) => (
                  <TableRow key={m.period}>
                    <TableHead scope="row" className="normal-case">
                      {periodLabel(m.period)}
                    </TableHead>
                    <TableCell align="right">
                      <Amount cents={m.revenueCents} />
                    </TableCell>
                    <TableCell align="right">
                      <Amount cents={m.cumulativeCents} emphasize />
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {ratio(m.cumulativeCents, overview.limitCents)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
        </div>

        <HelpDetails summary="Wie die Grenze gerechnet wird">
          <p>
            Maßgeblich sind die im Kalenderjahr <strong>vereinnahmten</strong> Erlöse abzüglich Erstattungen. Durchlaufende IVA anderer EU-Staaten
            aus dem OSS-Verfahren zählt nicht zu den Einnahmen. Bei Beginn der Tätigkeit im laufenden Jahr ist die Grenze zeitanteilig zu
            kürzen (ragguaglio ad anno) – das berücksichtigt diese Übersicht nicht.
          </p>
          <p>
            Warnstufen: ab 80 % Hinweis, ab 100 % der Grenze Austritt ab dem Folgejahr, ab 100.000 € sofortiger Austritt mit IVA-Pflicht ab dem
            überschreitenden Umsatz.
          </p>
        </HelpDetails>
      </div>
    </>
  );
}
