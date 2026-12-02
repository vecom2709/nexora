import "server-only";
import { and, count, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { controlEvents, disputes, payouts } from "@/db/schema";
import { getSettings } from "@/server/settings";
import { notifyAdminSafely } from "./deps";
import { recordEvent } from "./events";
import { countPendingPurchaseOrders, getSpend } from "./gate";
import { businessDayKey, isValidDayKey } from "./time";
import { parseControlInput } from "./validation";

/**
 * Taegliche Pruefung (Job control.daily_check): Liquiditaet, Limits, offene Freigaben, Fristen bei Anfechtungen,
 * nicht abgeglichene Auszahlungen, veraltete Datenquellen. Ergebnis im Ereignisprotokoll; Warnungen -> Benachrichtigung.
 */

export type DailyFinding = { code: string; severity: "info" | "warning" | "critical"; data?: Record<string, unknown> };

const DAY_MS = 86_400_000;

export async function runDailyCheck(opts?: { date?: string; now?: Date }): Promise<{ date: string; findings: DailyFinding[]; alreadyDone: boolean }> {
  const o = parseControlInput(
    z.object({ date: z.string().refine(isValidDayKey, "date: YYYY-MM-DD").optional(), now: z.date().optional() }).prefault({}),
    opts ?? {},
  );
  const now = o.now ?? new Date();
  const date = o.date ?? businessDayKey(now);
  const db = await getDb();

  // Idempotent je Tag: ein bereits protokollierter Tagescheck wird nicht wiederholt (Job-Wiederholung nach Fehler).
  const [done] = await db
    .select({ n: count() })
    .from(controlEvents)
    .where(and(eq(controlEvents.kind, "control.daily_check"), eq(controlEvents.entityId, date)));
  if (Number(done?.n ?? 0) > 0) return { date, findings: [], alreadyDone: true };

  const settings = await getSettings();
  const control = settings.control;
  const findings: DailyFinding[] = [];

  for (const area of ["purchaseOrders", "sales", "adSpend"] as const) {
    if (control.killSwitches[area]) findings.push({ code: "killswitch_active", severity: "warning", data: { area } });
  }
  if (control.mode !== "manual" && (control.limits.dailySpendCents === 0 || control.limits.monthlySpendCents === 0 || control.limits.maxPurchaseOrderCents === 0)) {
    findings.push({ code: "limits_not_configured", severity: "warning", data: { mode: control.mode } });
  }

  const spend = await getSpend(now);
  if (control.limits.monthlySpendCents > 0 && spend.monthCents >= Math.round(control.limits.monthlySpendCents * 0.9)) {
    findings.push({ code: "monthly_limit_near", severity: "warning", data: { monthCents: spend.monthCents, limitCents: control.limits.monthlySpendCents } });
  }

  try {
    const { getCashflow } = await import("@/server/cashflow");
    const cashflow = await getCashflow();
    if (!cashflow.reserves.configured) findings.push({ code: "reserves_not_configured", severity: "warning" });
    if (cashflow.freeCents === null) findings.push({ code: "liquidity_unknown", severity: "warning", data: { unknown: cashflow.unknown } });
    else if (cashflow.freeCents < control.limits.minLiquidityReserveCents) {
      findings.push({ code: "liquidity_below_reserve", severity: "critical", data: { freeCents: cashflow.freeCents, minReserveCents: control.limits.minLiquidityReserveCents } });
    }
    if (cashflow.sources.stripe === "connected" && (cashflow.sources.balanceTakenAt === null || cashflow.stripeBalanceStale)) {
      findings.push({ code: "stripe_balance_stale", severity: "warning", data: { takenAt: cashflow.sources.balanceTakenAt?.toISOString() ?? null } });
    }
    if (cashflow.sources.bankImportedAt === null || now.getTime() - cashflow.sources.bankImportedAt.getTime() > 7 * DAY_MS) {
      findings.push({ code: "bank_import_stale", severity: "info", data: { importedAt: cashflow.sources.bankImportedAt?.toISOString() ?? null } });
    }
  } catch (error) {
    findings.push({ code: "cashflow_failed", severity: "warning", data: { error: error instanceof Error ? error.message.slice(0, 300) : String(error) } });
  }

  const pending = await countPendingPurchaseOrders();
  if (pending > 0) findings.push({ code: "purchase_orders_waiting", severity: "info", data: { count: pending } });

  const [dueSoon] = await db
    .select({ n: count(), sum: sql<number>`coalesce(sum(${disputes.amountCents}), 0)` })
    .from(disputes)
    .where(and(inArray(disputes.status, ["warning_needs_response", "needs_response"]), lte(disputes.evidenceDueBy, new Date(now.getTime() + 3 * DAY_MS))));
  if (Number(dueSoon?.n ?? 0) > 0) {
    findings.push({ code: "dispute_evidence_due", severity: "critical", data: { count: Number(dueSoon?.n), amountCents: Number(dueSoon?.sum ?? 0) } });
  }

  const [unmatched] = await db
    .select({ n: count(), sum: sql<number>`coalesce(sum(${payouts.amountCents}), 0)` })
    .from(payouts)
    .where(and(eq(payouts.status, "paid"), isNull(payouts.bankTransactionId), lte(payouts.arrivalDate, new Date(now.getTime() - 7 * DAY_MS))));
  if (Number(unmatched?.n ?? 0) > 0) {
    findings.push({ code: "payouts_unmatched", severity: "warning", data: { count: Number(unmatched?.n), amountCents: Number(unmatched?.sum ?? 0) } });
  }

  const worst = findings.some((f) => f.severity === "critical") ? "critical" : findings.some((f) => f.severity === "warning") ? "warning" : "info";
  await recordEvent({
    kind: "control.daily_check",
    severity: worst,
    message: findings.length === 0 ? `Tagespruefung ${date}: keine Auffaelligkeiten` : `Tagespruefung ${date}: ${findings.map((f) => f.code).join(", ")}`,
    data: { date, findings, spend },
    entity: "control_day",
    entityId: date,
  });
  if (worst !== "info") await notifyAdminSafely("control_daily_check", { date, findings });
  return { date, findings, alreadyDone: false };
}
