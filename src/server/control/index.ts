import "server-only";
import type { ControlModule } from "@/server/contracts";
import { recordEvent } from "./events";
import { assertAllowed, checkPurchaseOrderAllowed, getMode } from "./gate";
import "./jobs";

/**
 * Control Center: Betriebsmodus (manual / semi / autopilot), Not-Aus (Lieferantenbestellungen, Verkaeufe, Werbung),
 * Ausgabenlimits, Freigabe jeder Lieferantenbestellung und Ereignisprotokoll (control_events).
 *
 * Modulfunktionen pruefen keine Berechtigung; das tun die Server Actions (control.read / control.write / control.killswitch).
 */

export {
  getMode,
  assertAllowed,
  assertSalesOpen,
  isSalesOpen,
  checkPurchaseOrderAllowed,
  blockingReasons,
  getSpend,
  countPendingPurchaseOrders,
  CONTROL_REASONS,
  FEED_STALE_MINUTES,
  type ControlReason,
  type PurchaseOrderCheck,
  type PurchaseOrderCheckItem,
} from "./gate";
export { recordEvent, listControlEvents, latestEventFor, getAutomationStats, actorLabels, type ControlEventRow, type ControlEventFilter, type AutomationStats } from "./events";
export { getControlState, setMode, setKillSwitch, updateLimits, recordControlSettingsChange, limitsSchema, KILL_SWITCH_AREAS, type ControlState, type KillSwitchArea, type LimitsInput } from "./admin";
export { runDailyCheck, type DailyFinding } from "./daily-check";
export { scheduleDailyCheck, DAILY_CHECK_HOUR } from "./jobs";
export {
  getDashboardMetrics,
  getSalesSeries,
  getProductPerformance,
  listUnprofitableVariants,
  listRecentPaidOrders,
  countPaidOrders,
  loadOrderEconomics,
  buildSeries,
  bucketKeys,
  isoWeekKey,
  totalsOf,
  GRANULARITIES,
  type Granularity,
  type SeriesPoint,
  type PeriodTotals,
  type ProductPerformance,
  type UnprofitableVariant,
  type DashboardMetrics,
  type OrderEconomics,
} from "./metrics";
export { buildRecommendations, RETURN_RATE_ALERT_BP, type Recommendation, type RecommendationInput, type RecommendationSeverity } from "./recommendations";
export { setControlDependenciesForTesting, notifyAdminSafely } from "./deps";
export * from "./time";

const _contract: ControlModule = { getMode, assertAllowed, recordEvent, checkPurchaseOrderAllowed };
void _contract;
