import type { Metadata } from "next";
import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { REPORT_ROUTES, ReportsNav } from "@/components/admin/finance/finance-nav";
import { REGIME_LABELS, currentQuarter, currentYear, labelOf, money, queryString, ratio } from "@/components/admin/finance/format";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { CrossBorderThreshold, ReportCard, thresholdLevel } from "@/components/admin/finance/report-parts";
import { Alert } from "@/components/ui/alert";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { getForfettarioOverview, getOssReport, getVatSummary } from "@/server/accounting";
import { getSettings } from "@/server/settings";
import { getCrossBorderB2cTurnoverCents } from "@/server/tax";

export const metadata: Metadata = { title: "Auswertungen" };
export const dynamic = "force-dynamic";

const TAX_SETTINGS = `${ADMIN_ROUTES.settings}/tax`;

export default async function ReportsPage() {
  const access = await pageAccess(["reports.read", "finance.read"]);
  if (!access.ok) return <NoAccess />;
  const year = currentYear();
  const quarter = currentQuarter();
  const settings = await getSettings();
  const { regime, ossRegistered, ossThresholdCents } = settings.tax;
  const isForfettario = regime === "forfettario";

  const [turnoverCents, previousTurnoverCents, oss, forfettario, vat] = await Promise.all([
    getCrossBorderB2cTurnoverCents(year),
    getCrossBorderB2cTurnoverCents(year - 1),
    getOssReport(year, quarter),
    isForfettario ? getForfettarioOverview(year) : Promise.resolve(null),
    isForfettario ? Promise.resolve(null) : getVatSummary(new Date(Date.UTC(year, 0, 1, 12)), new Date(Date.UTC(year, 11, 31, 12))),
  ]);

  const level = thresholdLevel(turnoverCents, ossThresholdCents, ossRegistered);
  const previousExceeded = previousTurnoverCents > ossThresholdCents;
  const ossRelevant = ossRegistered || level === "reached" || previousExceeded || oss.rows.length > 0;

  return (
    <>
      <AdminPageHeader
        title="Auswertungen"
        description="Steuerliche Auswertungen aus dem Journal. Sie bereiten Meldungen vor, ersetzen aber weder die Erklärung im Portal der Agenzia delle Entrate noch die Steuerberatung."
      />
      <ReportsNav active="overview" />

      <Alert
        tone="info"
        className="mb-6"
        title={`Eingestelltes Steuerregime: ${labelOf(REGIME_LABELS, regime)}`}
        action={
          <Link href={TAX_SETTINGS} className="text-sm font-medium text-foreground underline underline-offset-4">
            Regime und OSS in den Einstellungen ändern
          </Link>
        }
      >
        {isForfettario
          ? "Hervorgehoben sind die Auswertungen, die im Regime forfettario gebraucht werden: Grenzauslastung, Corrispettivi und – bei Fernverkäufen über der Schwelle – die OSS-Meldung. Die IVA-Übersicht ist in diesem Regime nur informativ."
          : "Hervorgehoben sind die Auswertungen für das Regime ordinario: IVA-Übersicht, Corrispettivi und – bei Fernverkäufen über der Schwelle – die OSS-Meldung. Die Forfettario-Übersicht ist in diesem Regime nur informativ."}
      </Alert>

      <div className="flex flex-col gap-6">
        <CrossBorderThreshold year={year} turnoverCents={turnoverCents} thresholdCents={ossThresholdCents} ossRegistered={ossRegistered} settingsHref={TAX_SETTINGS} />

        {previousExceeded && !ossRegistered ? (
          <Alert tone="danger" title={`Im Vorjahr ${year - 1} wurde die Schwelle überschritten (${money(previousTurnoverCents)})`}>
            Damit gilt das Bestimmungslandprinzip für Fernverkäufe an Privatkunden im gesamten laufenden Jahr – auch wenn der Umsatz des laufenden
            Jahres noch unter der Schwelle liegt. Der Shop berücksichtigt das Vorjahr bei der Steuerberechnung und rechnet diese Lieferungen bereits mit
            der IVA des Bestimmungslands. Ohne OSS-Registrierung müssten Sie sich in jedem Bestimmungsland einzeln registrieren: Bitte die
            OSS-Registrierung veranlassen und anschließend „OSS registriert“ in den Einstellungen aktivieren.
          </Alert>
        ) : null}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <ReportCard
            href={`${REPORT_ROUTES.oss}${queryString({ year, quarter })}`}
            title="OSS-Quartalsmeldung"
            description="Fernverkäufe an Privatkunden in anderen EU-Staaten je Bestimmungsland und Steuersatz – Grundlage der vierteljährlichen OSS-Erklärung."
            relevant={ossRelevant}
            relevanceLabel={ossRelevant ? "Jetzt relevant" : "Derzeit nicht nötig"}
          >
            Q{quarter} {year}: {oss.rows.length === 0 ? "keine OSS-Umsätze" : `${money(oss.totalVatCents)} IVA auf ${money(oss.totalNetCents)} netto`}
          </ReportCard>

          <ReportCard
            href={REPORT_ROUTES.corrispettivi}
            title="Corrispettivi-Register"
            description="Tagessummen der Verkäufe an Privatkunden ohne Rechnung (Zahlungsbelege) je Steuersatz – für das Registro dei corrispettivi."
            relevant
            relevanceLabel="In beiden Regimen"
          />

          <ReportCard
            href={`${REPORT_ROUTES.iva}${queryString({ year })}`}
            title="IVA-Übersicht (Regime ordinario)"
            description="IVA a debito aus Inlandsumsätzen, IVA a credito aus Kosten und der Saldo je Monat oder Quartal – Vorbereitung der Liquidazione IVA."
            relevant={!isForfettario}
            relevanceLabel={isForfettario ? "Nur informativ" : "Ihr Regime"}
          >
            {vat ? `${year}: Saldo ${money(vat.balanceCents)} (${vat.balanceCents >= 0 ? "Zahllast" : "Guthaben"})` : null}
          </ReportCard>

          <ReportCard
            href={`${REPORT_ROUTES.forfettario}${queryString({ year })}`}
            title="Forfettario-Übersicht"
            description="Auslastung der Umsatzgrenze mit Warnstufen sowie eine Schätzung von Imposta sostitutiva und INPS-Beiträgen."
            relevant={isForfettario}
            relevanceLabel={isForfettario ? "Ihr Regime" : "Nur informativ"}
          >
            {forfettario ? `${year}: ${money(forfettario.revenueCents)} von ${money(forfettario.limitCents)} (${ratio(forfettario.revenueCents, forfettario.limitCents)})` : null}
          </ReportCard>
        </div>
      </div>
    </>
  );
}
