import type { ShopSettings } from "@/server/settings";

/**
 * Regelbasierte Handlungsempfehlungen fuer das Dashboard (rein, ohne Datenbank). Jede Empfehlung hat einen stabilen
 * Code (Text in messages/admin/<locale>/dashboard.json -> recommendations.<code>) und verweist auf die zustaendige Seite.
 * Keine Prognose-Magie: jede Regel stuetzt sich auf einen gemessenen Zustand.
 */

export type RecommendationSeverity = "critical" | "warning" | "info";
export type Recommendation = {
  code: string;
  severity: RecommendationSeverity;
  params?: Record<string, string | number>;
  href: string;
};

export type RecommendationInput = {
  control: ShopSettings["control"];
  stripeMode: "test" | "live" | "unconfigured";
  cashflow: {
    freeCents: number | null;
    reservesConfigured: boolean;
    balanceTakenAt: Date | null;
    stripeBalanceStale: boolean;
    bankImportedAt: Date | null;
  } | null;
  pendingPurchaseOrders: number;
  openDisputes: number;
  unmatchedPayouts: number;
  lossProducts: number;
  unprofitableVariants: number;
  ordersWithoutFee: number;
  deadJobs: number | null;
  missingHandlers: number | null;
  returnRateBp: number | null;
  now: Date;
};

const DAY_MS = 86_400_000;
/** Retourenquote, ab der eine Pruefung empfohlen wird (10 %). */
export const RETURN_RATE_ALERT_BP = 1000;

export function buildRecommendations(input: RecommendationInput): Recommendation[] {
  const out: Recommendation[] = [];
  const c = input.control;
  for (const area of ["purchaseOrders", "sales", "adSpend"] as const) {
    if (c.killSwitches[area]) out.push({ code: "killswitch_active", severity: area === "sales" ? "critical" : "warning", params: { area }, href: "/admin/control" });
  }
  if (input.stripeMode === "unconfigured") out.push({ code: "stripe_not_connected", severity: "critical", href: "/admin/stripe" });
  else if (input.stripeMode === "test") out.push({ code: "stripe_test_mode", severity: "info", href: "/admin/stripe" });

  const cf = input.cashflow;
  if (cf) {
    if (input.stripeMode !== "unconfigured" && cf.balanceTakenAt === null) out.push({ code: "stripe_balance_missing", severity: "warning", href: "/admin/stripe" });
    else if (cf.stripeBalanceStale) out.push({ code: "stripe_balance_stale", severity: "warning", href: "/admin/stripe" });
    if (cf.bankImportedAt === null) out.push({ code: "bank_never_imported", severity: "warning", href: "/admin/bank" });
    else if (input.now.getTime() - cf.bankImportedAt.getTime() > 7 * DAY_MS) {
      out.push({ code: "bank_import_stale", severity: "info", params: { days: Math.floor((input.now.getTime() - cf.bankImportedAt.getTime()) / DAY_MS) }, href: "/admin/bank" });
    }
    if (!cf.reservesConfigured) out.push({ code: "reserves_not_configured", severity: "warning", href: "/admin/settings" });
    if (cf.freeCents !== null && cf.freeCents < c.limits.minLiquidityReserveCents) out.push({ code: "liquidity_below_reserve", severity: "critical", href: "/admin/control" });
  }

  if (c.mode !== "manual" && (c.limits.dailySpendCents === 0 || c.limits.monthlySpendCents === 0 || c.limits.maxPurchaseOrderCents === 0)) {
    out.push({ code: "automation_without_limits", severity: "warning", href: "/admin/control" });
  }
  if (input.pendingPurchaseOrders > 0) {
    out.push({ code: "purchase_orders_waiting", severity: "warning", params: { count: input.pendingPurchaseOrders }, href: "/admin/purchase-orders?status=pending" });
  }
  if (input.openDisputes > 0) out.push({ code: "disputes_open", severity: "critical", params: { count: input.openDisputes }, href: "/admin/stripe" });
  if (input.unmatchedPayouts > 0) out.push({ code: "payouts_unmatched", severity: "info", params: { count: input.unmatchedPayouts }, href: "/admin/bank" });
  if (input.lossProducts > 0) out.push({ code: "loss_products", severity: "warning", params: { count: input.lossProducts }, href: "/admin/statistics" });
  if (input.unprofitableVariants > 0) out.push({ code: "unprofitable_variants", severity: "warning", params: { count: input.unprofitableVariants }, href: "/admin/products" });
  if (input.ordersWithoutFee > 0) out.push({ code: "fees_missing", severity: "info", params: { count: input.ordersWithoutFee }, href: "/admin/automation" });
  if (input.deadJobs !== null && input.deadJobs > 0) out.push({ code: "dead_jobs", severity: "warning", params: { count: input.deadJobs }, href: "/admin/automation" });
  if (input.missingHandlers !== null && input.missingHandlers > 0) out.push({ code: "missing_handlers", severity: "warning", params: { count: input.missingHandlers }, href: "/admin/automation" });
  if (input.returnRateBp !== null && input.returnRateBp >= RETURN_RATE_ALERT_BP) {
    out.push({ code: "return_rate_high", severity: "warning", params: { rate: (input.returnRateBp / 100).toFixed(1) }, href: "/admin/statistics" });
  }

  const rank: Record<RecommendationSeverity, number> = { critical: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
