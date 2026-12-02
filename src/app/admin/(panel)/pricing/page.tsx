import type { Metadata } from "next";
import Link from "next/link";
import { Percent } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Panel } from "@/components/admin/commerce/list-parts";
import { categoryOptions, displayName } from "@/components/admin/commerce/lib/catalog";
import { bpToPercentInput, centsToInput, firstParam, hrefWithParams } from "@/components/admin/commerce/lib/forms";
import { TActionButton } from "@/components/admin/products/action-kit";
import { intlFormat } from "@/components/admin/products/format";
import { INTELLIGENCE_ROUTES, requirePermissionPage } from "@/components/admin/products/guard";
import { DiscountForm, ExchangeRateForm, PricingDefaultsForm, PricingRuleForm, SupplierTermsForm, type PricingRuleFormValues } from "@/components/admin/products/pricing-forms";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { can } from "@/lib/permissions";
import { adminListCategories } from "@/server/catalog";
import { formatRateMicros, getPricingInputs, listPricingRules, type PricingRule } from "@/server/pricing";
import { getSettings } from "@/server/settings";
import { listSuppliers } from "@/server/suppliers";
import {
  deletePricingRuleAction,
  enqueueRepriceAction,
  removeExchangeRateAction,
  saveDiscountAction,
  saveExchangeRateAction,
  savePricingDefaultsAction,
  savePricingRuleAction,
  saveSupplierTermsAction,
} from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("pricing");
  return { title: t("meta.title") };
}

const STALE_MS = 30 * 24 * 60 * 60 * 1000;

/** Waehrungen, deren Kurs aelter als 30 Tage ist (ausserhalb des Renderns berechnet). */
function staleCurrencies(rates: Record<string, { updatedAt: string }>): Set<string> {
  const now = Date.now();
  return new Set(Object.entries(rates).filter(([, rate]) => now - new Date(rate.updatedAt).getTime() > STALE_MS).map(([code]) => code));
}

function ruleToForm(rule: PricingRule | null): PricingRuleFormValues {
  if (!rule) {
    return {
      id: null,
      name: "",
      scope: "global",
      categoryId: "",
      priority: "0",
      targetMargin: "",
      minProfit: "",
      minMargin: "",
      maxPrice: "",
      rounding: "x90",
      paymentFeeBp: "",
      paymentFeeFixed: "",
      returnRate: "",
      adCost: "",
      otherCost: "",
      autoAdjust: false,
      autoDeactivate: false,
      active: true,
      notes: "",
    };
  }
  return {
    id: rule.id,
    name: rule.name ?? "",
    scope: rule.scope,
    categoryId: rule.categoryId ?? "",
    priority: String(rule.priority),
    targetMargin: bpToPercentInput(rule.targetMarginBp),
    minProfit: centsToInput(rule.minProfitCents),
    minMargin: bpToPercentInput(rule.minMarginBp),
    maxPrice: centsToInput(rule.maxPriceCents),
    rounding: rule.rounding,
    paymentFeeBp: bpToPercentInput(rule.paymentFeeBp),
    paymentFeeFixed: centsToInput(rule.paymentFeeFixedCents),
    returnRate: bpToPercentInput(rule.returnRateBp),
    adCost: bpToPercentInput(rule.adCostBp),
    otherCost: bpToPercentInput(rule.otherCostBp),
    autoAdjust: rule.autoAdjust,
    autoDeactivate: rule.autoDeactivate,
    active: rule.active,
    notes: rule.notes ?? "",
  };
}

export default async function PricingRulesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePermissionPage("products.read");
  const query = await searchParams;
  const t = await getAdminTranslations("pricing");
  const common = await getAdminTranslations("common");
  const f = intlFormat(await getAdminLocale());
  // Nacheinander: die eingebettete Datenbank hat nur eine Verbindung.
  const rules = await listPricingRules();
  const categories = await adminListCategories();
  const suppliers = await listSuppliers();
  const inputs = await getPricingInputs();
  const settings = await getSettings();
  const defaultLocale = settings.shop.defaultLocale;
  const canWrite = can(user.role, "products.write");
  const canSettings = can(user.role, "settings.write");
  const canSuppliers = can(user.role, "suppliers.write");
  const categoryName = new Map(categories.map((c) => [c.id, displayName(c, defaultLocale)]));
  const editId = firstParam(query.rule);
  const editing = rules.find((r) => r.id === editId) ?? null;
  const notMaintained = <span className="text-muted-foreground">{t("rules.notMaintained")}</span>;
  const stale = staleCurrencies(inputs.exchangeRates);

  return (
    <AdminIntlProvider namespaces={["products", "pricing"]}>
      <AdminPageHeader
        title={t("header.title")}
        description={t("header.description")}
        actions={
          canWrite ? (
            <TActionButton
              action={enqueueRepriceAction}
              fields={{}}
              variant="outline"
              successMessage={t("reprice.queued")}
              confirm={{ title: t("reprice.confirmTitle"), description: t("reprice.confirmText"), confirmLabel: common("actions.confirm"), cancelLabel: common("actions.cancel"), variant: "primary" }}
            >
              {t("reprice.button")}
            </TActionButton>
          ) : undefined
        }
      />

      {firstParam(query.saved) === "created" ? (
        <Alert tone="success" live className="mb-4">
          {t("form.created")}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-6">
        <Panel title={t("rules.title")} flush={rules.length > 0}>
          {rules.length === 0 ? (
            <EmptyState icon={<Percent />} title={t("rules.empty")} description={t("rules.emptyText")} className="py-10" />
          ) : (
            <Table label={t("rules.tableLabel")} wrapperClassName="rounded-none border-x-0 border-b-0">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("rules.name")}</TableHead>
                  <TableHead>{t("rules.scope")}</TableHead>
                  <TableHead align="right">{t("rules.priority")}</TableHead>
                  <TableHead>{t("rules.targets")}</TableHead>
                  <TableHead>{t("rules.costs")}</TableHead>
                  <TableHead>{t("rules.automation")}</TableHead>
                  <TableHead>{t("rules.status")}</TableHead>
                  <TableHead align="right">
                    <span className="sr-only">{common("actions.edit")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rules.map((rule) => {
                  const label = rule.name ?? t("rules.unnamed");
                  return (
                    <TableRow key={rule.id} aria-current={editing?.id === rule.id ? "true" : undefined} className={editing?.id === rule.id ? "bg-accent-soft" : undefined}>
                      <TableCell className="font-medium">{rule.name ?? <span className="text-muted-foreground">{t("rules.unnamed")}</span>}</TableCell>
                      <TableCell>{rule.scope === "global" ? t("rules.global") : t("rules.category", { name: categoryName.get(rule.categoryId ?? "") ?? "–" })}</TableCell>
                      <TableCell align="right" className="tabular-nums">
                        {rule.priority}
                      </TableCell>
                      <TableCell>
                        <ul className="flex flex-col gap-0.5 text-sm">
                          <li>{rule.targetMarginBp === null ? <>{t("rules.targetMargin", { value: "" })}{notMaintained}</> : t("rules.targetMargin", { value: f.bp(rule.targetMarginBp) })}</li>
                          {rule.minProfitCents !== null ? <li>{t("rules.minProfit", { value: f.money(rule.minProfitCents) })}</li> : null}
                          {rule.minMarginBp !== null ? <li>{t("rules.minMargin", { value: f.bp(rule.minMarginBp) })}</li> : null}
                          {rule.maxPriceCents !== null ? <li>{t("rules.maxPrice", { value: f.money(rule.maxPriceCents) })}</li> : null}
                        </ul>
                      </TableCell>
                      <TableCell>
                        <ul className="flex flex-col gap-0.5 text-sm">
                          <li>
                            {rule.paymentFeeBp === null || rule.paymentFeeFixedCents === null ? (
                              <>
                                {t("rules.paymentFee", { bp: "", fixed: "" })}
                                {notMaintained}
                              </>
                            ) : (
                              t("rules.paymentFee", { bp: f.bp(rule.paymentFeeBp), fixed: f.money(rule.paymentFeeFixedCents) })
                            )}
                          </li>
                          <li>{rule.returnRateBp === null ? <>{t("rules.returnRate", { value: "" })}{notMaintained}</> : t("rules.returnRate", { value: f.bp(rule.returnRateBp) })}</li>
                          <li>{rule.adCostBp === null ? <>{t("rules.adCost", { value: "" })}{notMaintained}</> : t("rules.adCost", { value: f.bp(rule.adCostBp) })}</li>
                          <li>{rule.otherCostBp === null ? <>{t("rules.otherCost", { value: "" })}{notMaintained}</> : t("rules.otherCost", { value: f.bp(rule.otherCostBp) })}</li>
                        </ul>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {rule.autoAdjust ? <Badge tone="accent">{t("rules.autoAdjust")}</Badge> : null}
                          {rule.autoDeactivate ? <Badge tone="warning">{t("rules.autoDeactivate")}</Badge> : null}
                          {!rule.autoAdjust && !rule.autoDeactivate ? <Badge>{t("rules.manualOnly")}</Badge> : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge tone={rule.active ? "success" : "neutral"} dot>
                          {rule.active ? t("rules.active") : t("rules.inactive")}
                        </Badge>
                      </TableCell>
                      <TableCell align="right">
                        {canWrite ? (
                          <div className="flex justify-end gap-2">
                            <Link
                              href={hrefWithParams(INTELLIGENCE_ROUTES.pricing, { rule: rule.id })}
                              scroll={false}
                              className={buttonVariants({ variant: "outline", size: "sm" })}
                              aria-label={t("rules.editLabel", { name: label })}
                            >
                              {t("rules.edit")}
                            </Link>
                            <TActionButton
                              action={deletePricingRuleAction}
                              fields={{ ruleId: rule.id }}
                              size="sm"
                              variant="ghost"
                              successMessage={t("rules.deleted")}
                              confirm={{ title: t("rules.deleteTitle"), description: t("rules.deleteText"), confirmLabel: t("rules.delete"), cancelLabel: common("actions.cancel") }}
                            >
                              {t("rules.delete")}
                            </TActionButton>
                          </div>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Panel>

        {canWrite ? (
          <Panel title={editing ? t("form.editTitle") : t("form.createTitle")} className="max-w-4xl">
            <PricingRuleForm
              key={editing?.id ?? "new"}
              action={savePricingRuleAction}
              values={ruleToForm(editing)}
              categoryOptions={categoryOptions(categories, defaultLocale)}
              cancelHref={editing ? INTELLIGENCE_ROUTES.pricing : null}
            />
          </Panel>
        ) : null}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Panel title={t("defaults.title")} description={t("defaults.description")}>
            {canSettings ? (
              <PricingDefaultsForm
                action={savePricingDefaultsAction}
                values={{
                  minProfit: centsToInput(settings.pricing.defaultMinProfitCents),
                  minMargin: bpToPercentInput(settings.pricing.defaultMinMarginBp),
                  blockNegative: settings.pricing.blockNegativeMargin,
                }}
              />
            ) : (
              <div className="flex flex-col gap-2 text-sm">
                <p>
                  {t("defaults.minProfit")}: {settings.pricing.defaultMinProfitCents === null ? notMaintained : f.money(settings.pricing.defaultMinProfitCents)}
                </p>
                <p>
                  {t("defaults.minMargin")}: {settings.pricing.defaultMinMarginBp === null ? notMaintained : f.bp(settings.pricing.defaultMinMarginBp)}
                </p>
                <p>
                  {t("defaults.blockNegative")}: {settings.pricing.blockNegativeMargin ? common("values.yes") : common("values.no")}
                </p>
                <p className="text-muted-foreground">{t("defaults.noPermission")}</p>
              </div>
            )}
          </Panel>
          <Panel title={t("discount.title")} description={t("discount.description")}>
            {canWrite ? (
              <DiscountForm action={saveDiscountAction} value={bpToPercentInput(inputs.expectedDiscountBp)} />
            ) : (
              <p className="text-sm">{inputs.expectedDiscountBp === null ? notMaintained : f.bp(inputs.expectedDiscountBp)}</p>
            )}
          </Panel>
        </div>

        <Panel title={t("rates.title")} description={t("rates.description")}>
          <div className="flex flex-col gap-6">
            {Object.keys(inputs.exchangeRates).length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("rates.empty")}</p>
            ) : (
              <>
                <Table label={t("rates.tableLabel")}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("rates.currency")}</TableHead>
                      <TableHead align="right">{t("rates.rate")}</TableHead>
                      <TableHead>{t("rates.note")}</TableHead>
                      <TableHead>{t("rates.updatedAt")}</TableHead>
                      <TableHead align="right">
                        <span className="sr-only">{t("rates.remove")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {Object.entries(inputs.exchangeRates).map(([currency, rate]) => {
                      return (
                        <TableRow key={currency}>
                          <TableCell className="font-mono font-medium">{currency}</TableCell>
                          <TableCell align="right" className="tabular-nums">
                            {formatRateMicros(rate.rateMicros)}
                          </TableCell>
                          <TableCell>{rate.note}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            {stale.has(currency) ? <Badge tone="warning">{f.date(rate.updatedAt)}</Badge> : f.date(rate.updatedAt)}
                          </TableCell>
                          <TableCell align="right">
                            {canWrite ? (
                              <TActionButton
                                action={removeExchangeRateAction}
                                fields={{ currency }}
                                size="sm"
                                variant="ghost"
                                successMessage={t("rates.removed")}
                                confirm={{ title: t("rates.removeTitle", { currency }), description: t("rates.removeText"), confirmLabel: t("rates.remove"), cancelLabel: common("actions.cancel") }}
                              >
                                {t("rates.remove")}
                              </TActionButton>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                <p className="text-xs text-muted-foreground">{t("rates.staleHint")}</p>
              </>
            )}
            {canWrite ? (
              <div className="max-w-3xl">
                <h3 className="mb-3 text-sm font-semibold">{t("rates.formTitle")}</h3>
                <ExchangeRateForm action={saveExchangeRateAction} />
              </div>
            ) : null}
          </div>
        </Panel>

        <Panel title={t("suppliers.title")} description={t("suppliers.description")}>
          {suppliers.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("suppliers.empty")}</p>
          ) : (
            <div className="flex flex-col gap-6">
              <Table label={t("suppliers.tableLabel")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("suppliers.supplier")}</TableHead>
                    <TableHead>{t("suppliers.currency")}</TableHead>
                    <TableHead align="right">{t("suppliers.shipping")}</TableHead>
                    <TableHead align="right">{t("suppliers.fee")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {suppliers.map((supplier) => {
                    const terms = inputs.supplierTerms[supplier.id];
                    const amount = (cents: number | null | undefined) =>
                      cents === null || cents === undefined ? notMaintained : `${centsToInput(cents)} ${terms?.currency ?? "EUR"}`;
                    return (
                      <TableRow key={supplier.id}>
                        <TableCell className="font-medium">{supplier.name}</TableCell>
                        <TableCell className="font-mono">{terms ? terms.currency : notMaintained}</TableCell>
                        <TableCell align="right" className="tabular-nums">
                          {amount(terms?.shippingCents)}
                        </TableCell>
                        <TableCell align="right" className="tabular-nums">
                          {amount(terms?.feeCents)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              {canSuppliers ? (
                <div className="max-w-3xl">
                  <h3 className="mb-3 text-sm font-semibold">{t("suppliers.formTitle")}</h3>
                  <SupplierTermsForm action={saveSupplierTermsAction} supplierOptions={suppliers.map((s) => ({ value: s.id, label: s.name }))} />
                </div>
              ) : null}
            </div>
          )}
        </Panel>
      </div>
    </AdminIntlProvider>
  );
}
