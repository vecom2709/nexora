import type { Metadata } from "next";
import Link from "next/link";
import { money } from "@/components/admin/finance/format";
import { bpToInput, centsToInput } from "@/components/admin/finance/inputs";
import { pageSettingsAccess } from "@/components/admin/finance/page-guard";
import { TaxSettingsForm } from "@/components/admin/finance/settings-forms";
import { SETTINGS_ROUTES, SettingsDenied, SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { DataList } from "@/components/ui/data-display";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { listInvoices } from "@/server/accounting";
import { getSettings } from "@/server/settings";
import { updateTaxSettingsAction } from "../actions";

export const metadata: Metadata = { title: "Einstellungen – Steuern" };
export const dynamic = "force-dynamic";

export default async function TaxSettingsPage() {
  const { canWrite } = await pageSettingsAccess();
  if (!canWrite) return <SettingsDenied active="tax" title="Steuern" />;
  const [{ tax }, documents] = await Promise.all([getSettings(), listInvoices({}, { page: 1, pageSize: 1 })]);

  return (
    <>
      <SettingsHeader
        active="tax"
        title="Steuern"
        description="Steuerregime, OSS, Preisangabe, Parameter des Regime forfettario und Nummernkreise. Alle Änderungen gelten nur für neue Bestellungen und Dokumente."
      />
      <div className="flex flex-col gap-6">
        <SettingsPanel>
          <TaxSettingsForm
            action={updateTaxSettingsAction}
            hasDocuments={documents.total > 0}
            values={{
              regime: tax.regime,
              ossRegistered: tax.ossRegistered,
              pricesIncludeVat: tax.pricesIncludeVat,
              forfettarioRevenueLimit: centsToInput(tax.forfettarioRevenueLimitCents),
              forfettarioCoefficient: bpToInput(tax.forfettarioCoefficientBp),
              forfettarioSubstituteTax: bpToInput(tax.forfettarioSubstituteTaxBp),
              inpsRate: bpToInput(tax.inpsRateBp),
              invoiceSeries: tax.invoiceSeries,
              creditNoteSeries: tax.creditNoteSeries,
              receiptSeries: tax.receiptSeries,
            }}
          />
        </SettingsPanel>

        <section aria-labelledby="fixed-values-title" className="rounded-xl border border-border bg-surface p-5 shadow-xs sm:p-6">
          <h2 id="fixed-values-title" className="text-base font-semibold text-foreground">
            Feste Werte
          </h2>
          <p className="mt-1 max-w-prose-wide text-sm text-muted-foreground">Diese Werte sind gesetzlich vorgegeben bzw. werden vom System geführt und lassen sich hier nicht ändern.</p>
          <DataList
            className="mt-3"
            items={[
              {
                label: "EU-Schwelle für Fernverkäufe an Privatkunden",
                value: (
                  <span>
                    {money(tax.ossThresholdCents)} netto je Kalenderjahr ·{" "}
                    <Link href={ADMIN_ROUTES.reports} className="text-accent underline-offset-4 hover:underline">
                      aktuellen Stand ansehen
                    </Link>
                  </span>
                ),
              },
              { label: "Zähler der FatturaPA-Dateinamen (progressivo invio)", value: String(tax.fatturapaProgressive) },
              {
                label: "Steuersätze je Land",
                value: (
                  <Link href={SETTINGS_ROUTES.vatRates} className="text-accent underline-offset-4 hover:underline">
                    Steuersätze pflegen
                  </Link>
                ),
              },
            ]}
          />
        </section>
      </div>
    </>
  );
}
