import type { Metadata } from "next";
import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { currentYear } from "@/components/admin/finance/format";
import { moneyIn, rateIn } from "@/components/admin/finance/i18n-format";
import { Section } from "@/components/admin/finance/parts";
import { InpsParamsForm, IrpefParamsForm, RemoveInpsYearForm, TaxGeneralForm } from "@/components/admin/finance/tax-forms";
import { TaxDisclaimer, TaxTabs } from "@/components/admin/finance/tax-parts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { getSettings } from "@/server/settings";
import { getTaxCenterConfig } from "@/server/tax-center";
import { removeInpsAction, saveInpsAction, saveIrpefAction, saveTaxGeneralAction } from "../actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("taxes");
  return { title: t("settings.metaTitle") };
}
export const dynamic = "force-dynamic";

export default async function TaxSettingsPage() {
  const access = await pageAccess("tax.read");
  if (!access.ok) return <NoAccess />;
  const [t, common, finance, lang, config, settings] = await Promise.all([
    getAdminTranslations("taxes"),
    getAdminTranslations("common"),
    getAdminTranslations("finance"),
    getAdminLocale(),
    getTaxCenterConfig(),
    getSettings(),
  ]);
  const canPrepare = access.can("tax.prepare");
  const inpsYears = Object.entries(config.inps).sort(([a], [b]) => b.localeCompare(a));
  const irpefYears = Object.entries(config.irpef).sort(([a], [b]) => b.localeCompare(a));
  const year = currentYear();

  return (
    <AdminIntlProvider namespaces={["taxes", "finance"]}>
      <AdminPageHeader title={t("settings.title")} description={t("settings.description")} />
      <TaxTabs active="settings" />
      <TaxDisclaimer />

      <p className="mb-6 text-sm text-muted-foreground">
        {t("settings.regime", { regime: finance(`regime.${settings.tax.regime}`), oss: settings.tax.ossRegistered ? common("values.yes") : common("values.no") })}{" "}
        {access.can("settings.write") ? (
          <Link href={`${ADMIN_ROUTES.settings}/tax`} className="rounded-xs text-accent underline-offset-4 hover:underline">
            {t("settings.regimeLink")}
          </Link>
        ) : null}
      </p>
      {!canPrepare ? <p className="mb-4 text-sm text-muted-foreground">{t("readOnly")}</p> : null}

      <div className="flex max-w-5xl flex-col gap-10">
        <Section title={t("settings.general.title")}>
          {canPrepare ? (
            <div className="rounded-xl border border-border bg-surface p-5 shadow-xs">
              <TaxGeneralForm action={saveTaxGeneralAction} values={config} />
            </div>
          ) : (
            <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
              <li>
                {t("settings.general.ivaPeriodicity")}: {t(`settings.general.${config.ivaPeriodicity ?? "none"}`)}
              </li>
              <li>
                {t("settings.general.crossBorder")}: {config.crossBorderReporting ? common("values.yes") : common("values.no")}
              </li>
              <li>
                {t("settings.general.reduction35")}: {config.inpsReduction35 ? common("values.yes") : common("values.no")}
              </li>
            </ul>
          )}
        </Section>

        <Section title={t("settings.inps.title")}>
          {inpsYears.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-5 py-6 text-sm text-muted-foreground">{t("settings.inps.none")}</p>
          ) : (
            <div className="overflow-x-auto">
              <Table label={t("settings.inps.configured")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("settings.inps.year")}</TableHead>
                    <TableHead align="right">{t("settings.inps.minimumIncome")}</TableHead>
                    <TableHead align="right">{t("settings.inps.fixed")}</TableHead>
                    <TableHead align="right">{t("settings.inps.rate")}</TableHead>
                    <TableHead align="right">{t("settings.inps.maxIncome")}</TableHead>
                    <TableHead>{t("settings.inps.source")}</TableHead>
                    {canPrepare ? <TableHead /> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {inpsYears.map(([y, p]) => (
                    <TableRow key={y}>
                      <TableCell className="tabular-nums">{y}</TableCell>
                      <TableCell align="right" className="tabular-nums">
                        {moneyIn(p.minimumIncomeCents, lang)}
                      </TableCell>
                      <TableCell align="right" className="tabular-nums">
                        {moneyIn(p.fixedContributionCents, lang)}
                      </TableCell>
                      <TableCell align="right" className="tabular-nums">
                        {rateIn(p.rateBp, lang)}
                      </TableCell>
                      <TableCell align="right" className="tabular-nums">
                        {p.maxIncomeCents === null ? "–" : moneyIn(p.maxIncomeCents, lang)}
                      </TableCell>
                      <TableCell className="max-w-xs break-words">{p.source}</TableCell>
                      {canPrepare ? (
                        <TableCell>
                          <RemoveInpsYearForm action={removeInpsAction} year={Number(y)} />
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {canPrepare ? (
            <div className="rounded-xl border border-border bg-surface p-5 shadow-xs">
              <InpsParamsForm action={saveInpsAction} defaultYear={year} />
            </div>
          ) : null}
        </Section>

        <Section title={t("settings.irpef.title")}>
          {irpefYears.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-5 py-6 text-sm text-muted-foreground">{t("settings.irpef.none")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {irpefYears.map(([y, p]) => (
                <li key={y} className="rounded-xl border border-border bg-surface p-4 text-sm shadow-xs">
                  <p className="font-semibold">{y}</p>
                  <ul className="mt-1 flex flex-col gap-0.5">
                    {p.brackets.map((b, i) => (
                      <li key={i} className="tabular-nums">
                        {b.upToCents === null ? t("settings.irpef.above") : t("settings.irpef.upTo", { amount: moneyIn(b.upToCents, lang) })}: {rateIn(b.rateBp, lang)}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("settings.irpef.source")}: {p.source}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {canPrepare ? (
            <div className="rounded-xl border border-border bg-surface p-5 shadow-xs">
              <IrpefParamsForm action={saveIrpefAction} defaultYear={year} />
            </div>
          ) : null}
        </Section>
      </div>
    </AdminIntlProvider>
  );
}
