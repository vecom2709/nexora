import Link from "next/link";
import { Calculator } from "lucide-react";
import { Panel } from "@/components/admin/commerce/list-parts";
import { TActionButton } from "@/components/admin/products/action-kit";
import { intlFormat } from "@/components/admin/products/format";
import { INTELLIGENCE_ROUTES } from "@/components/admin/products/guard";
import { ApplyRulesButton } from "@/components/admin/products/product-forms";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import type { Tone } from "@/lib/ui/status";
import type { AdminProduct } from "@/server/catalog";
import { evaluateProduct, type PricingEvaluation } from "@/server/pricing";
import { getSettings } from "@/server/settings";
import { applyPricingRulesAction, applyRecommendedPriceAction } from "../intelligence-actions";

const STATUS_TONE: Record<PricingEvaluation["status"], Tone> = {
  ok: "success",
  below_min_profit: "warning",
  below_min_margin: "warning",
  negative_margin: "danger",
  above_max_price: "warning",
  unknown: "neutral",
};

type RowKey =
  | "price"
  | "netRevenue"
  | "vat"
  | "purchase"
  | "supplierShipping"
  | "supplierFee"
  | "paymentFee"
  | "returnCost"
  | "adCost"
  | "otherCost"
  | "discount"
  | "totalCost"
  | "profit"
  | "margin";

const ROWS: { key: RowKey; field: keyof PricingEvaluation["cost"]; strong?: boolean }[] = [
  { key: "price", field: "priceCents" },
  { key: "vat", field: "vatCents" },
  { key: "netRevenue", field: "netRevenueCents", strong: true },
  { key: "purchase", field: "purchaseCents" },
  { key: "supplierShipping", field: "supplierShippingCents" },
  { key: "supplierFee", field: "supplierFeeCents" },
  { key: "paymentFee", field: "paymentFeeCents" },
  { key: "returnCost", field: "returnCostCents" },
  { key: "adCost", field: "adCostCents" },
  { key: "otherCost", field: "otherCostCents" },
  { key: "discount", field: "discountCents" },
  { key: "totalCost", field: "totalCostCents", strong: true },
  { key: "profit", field: "profitCents", strong: true },
  { key: "margin", field: "marginBp", strong: true },
];

export async function CalculationTab({ product }: { product: AdminProduct }) {
  const t = await getAdminTranslations("products");
  const common = await getAdminTranslations("common");
  const locale = await getAdminLocale();
  const f = intlFormat(locale);
  const settings = await getSettings();
  const evaluations = await evaluateProduct(product.id);
  const skuOf = new Map(product.variants.map((v) => [v.id, v.sku]));

  const unknownBadge = (
    <Badge tone="neutral" title={t("unknownHint")}>
      {t("unknown")}
    </Badge>
  );

  return (
    <div className="flex flex-col gap-6">
      <Panel
        title={t("calculation.title")}
        description={t("calculation.description")}
        actions={
          <>
            {evaluations.length > 0 ? <ApplyRulesButton action={applyPricingRulesAction} productId={product.id} /> : null}
            <Link href={INTELLIGENCE_ROUTES.pricing} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              {t("calculation.editRules")}
            </Link>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">{t(`calculation.regime.${settings.tax.regime}`)}</p>
      </Panel>

      {evaluations.length === 0 ? (
        <EmptyState icon={<Calculator />} title={t("calculation.noVariants")} className="py-10" />
      ) : (
        evaluations.map((evaluation) => {
          const sku = skuOf.get(evaluation.variantId) ?? evaluation.variantId;
          const cost = evaluation.cost;
          const rec = evaluation.recommendation;
          const isUnknown = (field: string) => cost.unknown.includes(field);
          const value = (row: (typeof ROWS)[number]) => {
            const raw = cost[row.field];
            if (row.key === "margin") return raw === null ? unknownBadge : f.bp(raw as number);
            if (row.key === "purchase" && isUnknown("purchaseCents")) return unknownBadge;
            if (raw === null || raw === undefined) return unknownBadge;
            return f.money(raw as number);
          };
          const notSet = t("calculation.notSet");
          const targets = evaluation.targets;
          const canApply = rec.recommendedPriceCents !== null && rec.recommendedPriceCents !== rec.currentPriceCents;
          return (
            <Panel
              key={evaluation.variantId}
              title={
                <span className="flex flex-wrap items-center gap-2">
                  {t("calculation.variantTitle", { sku })}
                  <Badge tone={STATUS_TONE[evaluation.status]} dot>
                    {t(`calculation.status.${evaluation.status}`)}
                  </Badge>
                </span>
              }
              description={
                <>
                  {t("calculation.rule")}: {cost.ruleId ? (evaluation.ruleName ?? t("calculation.ruleUnnamed")) : t("calculation.ruleNone")}
                </>
              }
            >
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
                <div className="lg:col-span-3">
                  <Table label={t("calculation.tableLabel", { sku })}>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("calculation.component")}</TableHead>
                        <TableHead align="right">{t("calculation.amount")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {ROWS.map((row) => (
                        <TableRow key={row.key}>
                          <TableCell className={row.strong ? "font-medium" : undefined}>{t(`calculation.rows.${row.key}`)}</TableCell>
                          <TableCell
                            align="right"
                            className={`whitespace-nowrap tabular-nums ${row.strong ? "font-semibold" : ""} ${row.key === "profit" && (cost.profitCents ?? 0) < 0 ? "text-danger" : ""}`}
                          >
                            {value(row)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex flex-col gap-4 lg:col-span-2">
                  <div className="rounded-lg border border-border bg-muted/40 p-4">
                    <p className="text-sm text-muted-foreground">{t("calculation.recommended")}</p>
                    <p className="text-2xl font-semibold tabular-nums">
                      {rec.recommendedPriceCents === null ? t("calculation.noRecommendation") : f.money(rec.recommendedPriceCents)}
                    </p>
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                      <dt className="text-muted-foreground">{t("calculation.minPrice")}</dt>
                      <dd className="text-right tabular-nums">{rec.minPriceCents === null ? unknownBadge : f.money(rec.minPriceCents)}</dd>
                      <dt className="text-muted-foreground">{t("calculation.maxPrice")}</dt>
                      <dd className="text-right tabular-nums">{rec.maxPriceCents === null ? notSet : f.money(rec.maxPriceCents)}</dd>
                    </dl>
                    {rec.reasons.length > 0 ? (
                      <ul className="mt-3 flex flex-wrap gap-1.5">
                        {rec.reasons.map((reason) => (
                          <li key={reason}>
                            <Badge>{t.has(`calculation.reasons.${reason}`) ? t(`calculation.reasons.${reason}`) : reason}</Badge>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {canApply ? (
                      <div className="mt-4">
                        <TActionButton
                          action={applyRecommendedPriceAction}
                          fields={{ productId: product.id, variantId: evaluation.variantId }}
                          variant="primary"
                          size="sm"
                          successMessage={t("calculation.applied")}
                          confirm={{
                            title: t("calculation.applyConfirmTitle", { from: f.money(rec.currentPriceCents), to: f.money(rec.recommendedPriceCents ?? 0) }),
                            description: t("calculation.applyConfirmText"),
                            confirmLabel: t("calculation.apply"),
                            cancelLabel: common("actions.cancel"),
                            variant: "primary",
                          }}
                        >
                          {t("calculation.apply")}
                        </TActionButton>
                      </div>
                    ) : null}
                  </div>
                  <p className="text-sm">
                    <span className="text-muted-foreground">{t("calculation.actionLabel")}: </span>
                    {t(`calculation.action.${evaluation.action}`)}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t("calculation.targets", {
                      minProfit: targets.minProfitCents === null ? notSet : f.money(targets.minProfitCents),
                      minMargin: targets.minMarginBp === null ? notSet : f.bp(targets.minMarginBp),
                      target: targets.targetMarginBp === null ? notSet : f.bp(targets.targetMarginBp),
                      max: targets.maxPriceCents === null ? notSet : f.money(targets.maxPriceCents),
                      rounding: targets.rounding,
                    })}
                  </p>
                  {cost.currency.code !== "EUR" ? (
                    cost.currency.rateMicros === null ? (
                      <Alert tone="warning">{t("calculation.currencyMissing", { currency: cost.currency.code })}</Alert>
                    ) : (
                      <Alert tone="info">
                        {t("calculation.currency", {
                          currency: cost.currency.code,
                          rate: (cost.currency.rateMicros / 1_000_000).toLocaleString(locale, { maximumFractionDigits: 6 }),
                          date: f.date(cost.currency.rateUpdatedAt),
                          note: cost.currency.rateNote ?? "",
                        })}
                      </Alert>
                    )
                  ) : null}
                  {cost.partial ? (
                    <Alert tone="warning">
                      {t("calculation.partialHint", {
                        keys: cost.unknown
                          .filter((k) => ["returnCostCents", "adCostCents", "otherCostCents", "discountCents"].includes(k))
                          .map((k) => t(`calculation.rows.${k.replace(/Cents$/, "")}`))
                          .join(", "),
                      })}
                    </Alert>
                  ) : null}
                </div>
              </div>
            </Panel>
          );
        })
      )}
    </div>
  );
}
