import "server-only";
import { and, eq, gte, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { orderItems, orders, payments, purchaseOrderItems, purchaseOrders, supplierSyncRuns, suppliers, variants } from "@/db/schema";
import { DomainError, type ControlActionKind, type ControlMode } from "@/server/contracts";
import { getSettings, type ShopSettings } from "@/server/settings";
import { loadPricing } from "./deps";
import { recordEvent } from "./events";
import { startOfBusinessDay, startOfBusinessMonth } from "./time";
import { parseControlInput } from "./validation";

/**
 * Freigabelogik des Control Centers (ohne Job-Registrierung, damit auch die Lieferantenbestellungen
 * dieses Modul laden koennen, ohne die Job-Registry zu beruehren).
 */

/** Stabile Begruendungscodes (UI uebersetzt ueber messages/admin/<locale>/control.json -> reasons.*). */
export const CONTROL_REASONS = [
  "killswitch_purchase_orders",
  "killswitch_sales",
  "killswitch_ad_spend",
  "mode_manual",
  "mode_semi",
  "approval_threshold",
  "limit_not_configured",
  "max_purchase_order_exceeded",
  "daily_limit_exceeded",
  "monthly_limit_exceeded",
  "liquidity_unknown",
  "liquidity_insufficient",
  "supplier_inactive",
  "stock_unknown",
  "stock_insufficient",
  "feed_stale",
  "price_increased",
  "margin_negative",
] as const;
export type ControlReason = (typeof CONTROL_REASONS)[number];

/** Grund, der auch eine manuelle Uebermittlung verhindert (Not-Aus). */
const HARD_REASONS: ReadonlySet<ControlReason> = new Set(["killswitch_purchase_orders"]);
/** Feedstand, ab dem Bestand/Preis als veraltet gelten. */
export const FEED_STALE_MINUTES = 24 * 60;
const SPEND_STATUSES = ["sent", "confirmed", "shipped", "delivered"] as const;

export async function getMode(): Promise<ControlMode> {
  return (await getSettings()).control.mode;
}

/* ------------------------------------------------------------------ */
/* Ausgaben                                                            */
/* ------------------------------------------------------------------ */

/** Lieferantenausgaben (Waren + Versand) uebermittelter Bestellungen ab `since`. */
async function spendSince(since: Date): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ sum: sql<number>`coalesce(sum(${purchaseOrders.costCents} + ${purchaseOrders.shippingCostCents}), 0)` })
    .from(purchaseOrders)
    .where(and(inArray(purchaseOrders.status, [...SPEND_STATUSES]), gte(purchaseOrders.sentAt, since)));
  return Number(row?.sum ?? 0);
}

export async function getSpend(now: Date = new Date()): Promise<{ todayCents: number; monthCents: number }> {
  return { todayCents: await spendSince(startOfBusinessDay(now)), monthCents: await spendSince(startOfBusinessMonth(now)) };
}

/* ------------------------------------------------------------------ */
/* assertAllowed                                                       */
/* ------------------------------------------------------------------ */

const assertSchema = z.object({
  kind: z.enum(["purchase_order.send", "price.adjust", "product.publish", "product.deactivate", "ad.spend", "sales.checkout"]),
  ctx: z
    .object({
      amountCents: z.number().int().min(0).optional(),
      automatic: z.boolean().optional(),
      entity: z.string().max(100).optional(),
      entityId: z.string().max(200).optional(),
    })
    .prefault({}),
});

/** Gruende, aus denen eine Handlung gesperrt ist (leer = erlaubt). Rein, fuer Tests und Oberflaeche. */
export function blockingReasons(
  control: ShopSettings["control"],
  kind: ControlActionKind,
  ctx: { amountCents?: number; automatic?: boolean },
  spend?: { todayCents: number; monthCents: number },
): ControlReason[] {
  const reasons: ControlReason[] = [];
  const automatic = ctx.automatic === true;
  const amount = ctx.amountCents ?? 0;
  const { killSwitches, limits, mode } = control;
  switch (kind) {
    case "sales.checkout":
      if (killSwitches.sales) reasons.push("killswitch_sales");
      break;
    case "purchase_order.send":
      if (killSwitches.purchaseOrders) reasons.push("killswitch_purchase_orders");
      if (automatic) {
        if (mode === "manual") reasons.push("mode_manual");
        if (mode === "semi" && (control.requireApproval.purchaseOrdersAboveCents === 0 || amount > control.requireApproval.purchaseOrdersAboveCents)) {
          reasons.push("approval_threshold");
        }
        if (limits.dailySpendCents === 0 || limits.monthlySpendCents === 0 || limits.maxPurchaseOrderCents === 0) reasons.push("limit_not_configured");
        if (limits.maxPurchaseOrderCents > 0 && amount > limits.maxPurchaseOrderCents) reasons.push("max_purchase_order_exceeded");
        if (spend && limits.dailySpendCents > 0 && spend.todayCents + amount > limits.dailySpendCents) reasons.push("daily_limit_exceeded");
        if (spend && limits.monthlySpendCents > 0 && spend.monthCents + amount > limits.monthlySpendCents) reasons.push("monthly_limit_exceeded");
      }
      break;
    case "ad.spend":
      if (killSwitches.adSpend) reasons.push("killswitch_ad_spend");
      if (automatic) {
        if (mode !== "autopilot") reasons.push(mode === "manual" ? "mode_manual" : "mode_semi");
        if (limits.dailySpendCents === 0 || limits.monthlySpendCents === 0) reasons.push("limit_not_configured");
        if (spend && limits.dailySpendCents > 0 && spend.todayCents + amount > limits.dailySpendCents) reasons.push("daily_limit_exceeded");
        if (spend && limits.monthlySpendCents > 0 && spend.monthCents + amount > limits.monthlySpendCents) reasons.push("monthly_limit_exceeded");
      }
      break;
    case "price.adjust":
    case "product.publish":
      // Automatische Preis- und Sortimentsaenderungen nur im Autopiloten; semi = Vorschlag mit Freigabe.
      if (automatic && mode !== "autopilot") reasons.push(mode === "manual" ? "mode_manual" : "mode_semi");
      break;
    case "product.deactivate":
      // Schutzmassnahme (z. B. negativer Deckungsbeitrag): ab semi automatisch erlaubt.
      if (automatic && mode === "manual") reasons.push("mode_manual");
      break;
  }
  return reasons;
}

/**
 * Wirft DomainError("control_blocked", ..., { kind, reasons }), wenn Not-Aus, Modus oder Limits die Handlung verbieten.
 * Sperren werden im Ereignisprotokoll vermerkt.
 */
export async function assertAllowed(
  kind: ControlActionKind,
  ctx?: { amountCents?: number; automatic?: boolean; entity?: string; entityId?: string },
): Promise<void> {
  const input = parseControlInput(assertSchema, { kind, ctx: ctx ?? {} });
  const settings = await getSettings();
  const needsSpend = input.ctx.automatic === true && (input.kind === "purchase_order.send" || input.kind === "ad.spend");
  const spend = needsSpend ? await getSpend() : undefined;
  const reasons = blockingReasons(settings.control, input.kind, input.ctx, spend);
  if (reasons.length === 0) return;
  await recordEvent({
    kind: `${input.kind.split(".")[0]}.blocked`,
    severity: "warning",
    message: `Control Center sperrt ${input.kind}: ${reasons.join(", ")}`,
    data: { kind: input.kind, reasons, amountCents: input.ctx.amountCents ?? null, automatic: input.ctx.automatic === true },
    entity: input.ctx.entity ?? null,
    entityId: input.ctx.entityId ?? null,
  });
  throw new DomainError("control_blocked", `Vom Control Center gesperrt: ${reasons.join(", ")}`, { kind: input.kind, reasons });
}

/**
 * Fuer die Kasse: wirft DomainError("sales_paused"), solange der Not-Aus "Verkaeufe" aktiv ist.
 * Bestehende Bestellungen (Zahlung, Versand, Erstattung) bleiben unberuehrt.
 */
export async function assertSalesOpen(): Promise<void> {
  const settings = await getSettings();
  if (!settings.control.killSwitches.sales) return;
  throw new DomainError("sales_paused", "Neue Verkaeufe sind vorruebergehend pausiert (Not-Aus).", { reasons: ["killswitch_sales"] });
}

/** true, wenn neue Verkaeufe moeglich sind (fuer Hinweise im Shop, ohne Fehler). */
export async function isSalesOpen(): Promise<boolean> {
  return !(await getSettings()).control.killSwitches.sales;
}

/* ------------------------------------------------------------------ */
/* Pruefung vor jeder Lieferantenbestellung                            */
/* ------------------------------------------------------------------ */

export type PurchaseOrderCheckItem = {
  supplierSku: string;
  name: string;
  quantity: number;
  /** Einkaufspreis laut Lieferantenbestellung. */
  unitCostCents: number;
  /** Aktueller Einkaufspreis (live vom Adapter oder letzter Feedstand); null = unbekannt. */
  currentUnitCostCents: number | null;
  stock: number | null;
  /** Woher Bestand/Preis stammen. */
  source: "adapter" | "feed" | "none";
  /** Alter des Feedstands in Minuten (nur source "feed"). */
  feedAgeMinutes: number | null;
};

export type PurchaseOrderCheck = {
  purchaseOrderId: string;
  allowed: boolean;
  requiresApproval: boolean;
  reasons: ControlReason[];
  automatic: boolean;
  mode: ControlMode;
  checkedAt: Date;
  amounts: {
    /** Gespeicherter Betrag (Waren + Versand). */
    storedCents: number;
    /** Neu berechnet mit aktuellem Einkaufspreis. */
    currentCents: number;
    /** Nettoerloes der zugehoerigen Positionen nach Rabatt (Positionen sind rabattiert gespeichert) inkl. anteiligem Versand. */
    revenueNetCents: number;
    /** Deckungsbeitrag dieser Lieferung: der kleinere der bekannten Werte (vorsichtig). */
    contributionCents: number;
    /** Aus der Bestellung: Nettoerloes - aktuelle Einkaufskosten - anteilige Zahlungsgebuehr. */
    orderContributionCents: number;
    /** Vollkosten laut PricingModule (inkl. Retouren-, Werbe- und sonstiger Kosten); null = nicht verfuegbar/unbekannt. */
    pricingContributionCents: number | null;
  };
  spend: { todayCents: number; monthCents: number; dailyLimitCents: number; monthlyLimitCents: number; maxPerOrderCents: number };
  liquidity: { freeCents: number | null; requiredCents: number; minReserveCents: number };
  items: PurchaseOrderCheckItem[];
  /** Hinweise ohne Sperrwirkung (z. B. "pricing_unavailable", "availability_check_failed"). */
  notes: string[];
};

const checkSchema = z.object({ purchaseOrderId: z.uuid(), automatic: z.boolean() });

type LiveAvailability = Map<string, { stock: number | null; unitCostCents: number | null }>;

/** Live-Abfrage beim Lieferanten, falls dessen Adapter das kann (purchase-orders.ts). Fehler -> null + Hinweis. */
async function liveAvailability(purchaseOrderId: string, notes: string[]): Promise<LiveAvailability | null> {
  try {
    const mod = await import("@/server/suppliers/purchase-orders");
    return await mod.fetchSupplierAvailability(purchaseOrderId);
  } catch (error) {
    notes.push("availability_check_failed");
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: "warn", msg: "control_availability_failed", purchaseOrderId, error: error instanceof Error ? error.message : String(error) }));
    return null;
  }
}

function share(total: number, part: number, whole: number): number {
  if (whole <= 0 || total === 0) return 0;
  return Math.round((total * part) / whole);
}

/**
 * Zeitpunkt des letzten ERFOLGREICHEN Feedabgleichs eines Lieferanten (ab dann gelten Bestand und Einkaufspreis).
 * suppliers.lastSyncAt wird auch nach gescheiterten Laeufen gesetzt (fuer den Planer) und taugt deshalb nicht als
 * Feedstand. Massgeblich ist das Protokoll supplier_sync_runs (status "succeeded"). Gibt es fuer den Lieferanten noch
 * gar keinen protokollierten Lauf (Altbestand bzw. ausserhalb des Imports gesetzt), bleibt lastSyncAt der einzige
 * bekannte Wert. null = kein erfolgreicher Abgleich bekannt.
 */
export async function lastSuccessfulFeedSyncAt(supplier: { id: string; lastSyncAt: Date | null }): Promise<Date | null> {
  const db = await getDb();
  const [row] = await db
    .select({
      runs: sql<number>`count(*)::int`,
      succeededAt: sql<string | Date | null>`max(coalesce(${supplierSyncRuns.finishedAt}, ${supplierSyncRuns.startedAt})) filter (where ${supplierSyncRuns.status} = 'succeeded')`,
    })
    .from(supplierSyncRuns)
    .where(eq(supplierSyncRuns.supplierId, supplier.id));
  if (!row || Number(row.runs) === 0) return supplier.lastSyncAt;
  return row.succeededAt === null ? null : new Date(row.succeededAt);
}

/**
 * Prueft vor JEDER Uebermittlung: Not-Aus, Modus, Bestand und Einkaufspreis (live, sonst letzter Feedstand mit Alter),
 * Deckungsbeitrag (PricingModule, sonst aus der Bestellung), Liquiditaet (frei verfuegbar >= Reserve + Betrag),
 * Hoechstbetrag sowie Tages- und Monatslimit.
 *
 * automatic = true (Job/Autopilot): jeder Grund verhindert die Uebermittlung; ausser beim Not-Aus ist dann eine Freigabe moeglich.
 * automatic = false (Mensch gibt frei): nur der Not-Aus sperrt; die uebrigen Gruende werden als Hinweise geliefert.
 */
export async function checkPurchaseOrderAllowed(po: { purchaseOrderId: string; automatic: boolean }): Promise<PurchaseOrderCheck> {
  const input = parseControlInput(checkSchema, po);
  const settings = await getSettings();
  const control = settings.control;
  const db = await getDb();
  const now = new Date();
  const notes: string[] = [];

  const [row] = await db
    .select({ po: purchaseOrders, supplier: suppliers, order: orders })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
    .innerJoin(orders, eq(orders.id, purchaseOrders.orderId))
    .where(eq(purchaseOrders.id, input.purchaseOrderId))
    .limit(1);
  if (!row) throw new DomainError("purchase_order_not_found", `Lieferantenbestellung ${input.purchaseOrderId} nicht gefunden`, { purchaseOrderId: input.purchaseOrderId });

  const lines = await db
    .select({
      supplierSku: purchaseOrderItems.supplierSku,
      name: purchaseOrderItems.name,
      quantity: purchaseOrderItems.quantity,
      unitCostCents: purchaseOrderItems.unitCostCents,
      orderItemId: purchaseOrderItems.orderItemId,
      variantId: orderItems.variantId,
      itemNetCents: orderItems.netCents,
      unitGrossCents: orderItems.unitGrossCents,
      variantStock: variants.stock,
      variantCost: variants.costCents,
    })
    .from(purchaseOrderItems)
    .innerJoin(orderItems, eq(orderItems.id, purchaseOrderItems.orderItemId))
    .leftJoin(variants, eq(variants.id, orderItems.variantId))
    .where(eq(purchaseOrderItems.purchaseOrderId, row.po.id));

  // Bestand und Einkaufspreis.
  const live = await liveAvailability(row.po.id, notes);
  // Feedstand = letzter ERFOLGREICHER Abgleich; ein gescheiterter Lauf macht alte Werte nicht wieder frisch.
  const feedSyncedAt = await lastSuccessfulFeedSyncAt(row.supplier);
  const hasFeed = row.supplier.type === "csv_feed" || row.supplier.type === "xml_feed" || (row.supplier.type === "api" && feedSyncedAt !== null);
  const feedAgeMinutes = feedSyncedAt ? Math.max(0, Math.floor((now.getTime() - feedSyncedAt.getTime()) / 60_000)) : null;
  // variants.stock enthaelt die eigene Reservierung immer schon: vor dem naechsten Feedabgleich durch reserveStock,
  // danach, weil der Feedimport offene Reservierungen (auch die dieser noch nicht uebermittelten PO) vom
  // Lieferantenbestand abzieht. Der Bestand reicht deshalb genau dann, wenn variants.stock >= 0 ist.
  const reasons = new Set<ControlReason>();
  const items: PurchaseOrderCheckItem[] = lines.map((l) => {
    const liveItem = live?.get(l.supplierSku);
    if (liveItem) {
      const item: PurchaseOrderCheckItem = {
        supplierSku: l.supplierSku,
        name: l.name,
        quantity: l.quantity,
        unitCostCents: l.unitCostCents,
        currentUnitCostCents: liveItem.unitCostCents ?? l.variantCost ?? null,
        stock: liveItem.stock,
        source: "adapter",
        feedAgeMinutes: null,
      };
      if (liveItem.stock === null) reasons.add("stock_unknown");
      else if (liveItem.stock < l.quantity) reasons.add("stock_insufficient");
      return item;
    }
    const item: PurchaseOrderCheckItem = {
      supplierSku: l.supplierSku,
      name: l.name,
      quantity: l.quantity,
      unitCostCents: l.unitCostCents,
      currentUnitCostCents: l.variantCost ?? null,
      stock: hasFeed && l.variantStock !== null ? l.variantStock : null,
      source: hasFeed && l.variantStock !== null ? "feed" : "none",
      feedAgeMinutes: hasFeed ? feedAgeMinutes : null,
    };
    if (item.stock === null) reasons.add("stock_unknown");
    else if (item.stock < 0) reasons.add("stock_insufficient");
    if (hasFeed && (feedAgeMinutes === null || feedAgeMinutes > FEED_STALE_MINUTES)) reasons.add("feed_stale");
    return item;
  });
  if (items.some((i) => i.currentUnitCostCents !== null && i.currentUnitCostCents > i.unitCostCents)) reasons.add("price_increased");

  const storedCents = row.po.costCents + row.po.shippingCostCents;
  const currentGoods = items.reduce((s, i) => s + i.quantity * Math.max(i.unitCostCents, i.currentUnitCostCents ?? i.unitCostCents), 0);
  const currentCents = currentGoods + row.po.shippingCostCents;

  // Deckungsbeitrag dieser Lieferung.
  const itemsNet = lines.reduce((s, l) => s + l.itemNetCents, 0);
  // order_items.net_cents ist bereits NACH Rabatt gespeichert, orders.items_net_cents dagegen VOR Rabatt. Die Anteile
  // fuer Versand und Zahlungsgebuehr deshalb auf der rabattierten Warensumme bilden; der Rabatt selbst steckt schon in
  // itemsNet und wird nicht noch einmal abgezogen.
  const orderItemsNet = row.order.itemsNetCents - row.order.discountNetCents;
  const shippingShare = share(row.order.shippingNetCents, itemsNet, orderItemsNet);
  const [fee] = await db
    .select({ fee: sql<number | null>`sum(${payments.feeCents})`, missing: sql<number>`count(*) filter (where ${payments.feeCents} is null)` })
    .from(payments)
    .where(and(eq(payments.orderId, row.order.id), inArray(payments.status, ["succeeded", "partially_refunded", "refunded"])));
  const feeShare = share(Number(fee?.fee ?? 0), itemsNet, orderItemsNet);
  const revenueNetCents = itemsNet + shippingShare;
  const orderContribution = revenueNetCents - currentCents - feeShare;
  let pricingContributionCents: number | null = null;
  const liveDiffers = items.some((i) => i.source === "adapter");
  const pricing = await loadPricing();
  if (!pricing) {
    notes.push("pricing_unavailable");
  } else if (!liveDiffers && lines.every((l) => l.variantId !== null)) {
    try {
      let profit = 0;
      let known = true;
      for (const l of lines) {
        const cost = await pricing.computeCost(l.variantId as string, { priceCents: l.unitGrossCents });
        if (cost.profitCents === null) {
          known = false;
          break;
        }
        profit += cost.profitCents * l.quantity;
      }
      if (known) {
        pricingContributionCents = profit;
      } else {
        notes.push("pricing_unknown");
      }
    } catch (error) {
      notes.push("pricing_failed");
      console.error(JSON.stringify({ ts: new Date().toISOString(), level: "warn", msg: "control_pricing_failed", error: error instanceof Error ? error.message : String(error) }));
    }
  }
  const contributionCents = pricingContributionCents === null ? orderContribution : Math.min(orderContribution, pricingContributionCents);
  if (contributionCents < 0) reasons.add("margin_negative");

  if (!row.supplier.active) reasons.add("supplier_inactive");

  // Modus, Not-Aus, Limits.
  const spend = await getSpend(now);
  for (const r of blockingReasons(control, "purchase_order.send", { amountCents: currentCents, automatic: input.automatic }, spend)) reasons.add(r);

  // Liquiditaet: frei verfuegbar (ohne diese, bereits als Ruecklage gefuehrte PO) >= Mindestreserve + Betrag.
  let freeCents: number | null = null;
  try {
    const { getCashflow } = await import("@/server/cashflow");
    const cashflow = await getCashflow();
    const countedAsReserve = (row.po.status === "pending" || row.po.status === "failed") && !["cancelled", "refunded"].includes(row.order.status);
    freeCents = cashflow.freeCents === null ? null : cashflow.freeCents + (countedAsReserve ? storedCents : 0);
  } catch (error) {
    notes.push("cashflow_failed");
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: "warn", msg: "control_cashflow_failed", error: error instanceof Error ? error.message : String(error) }));
  }
  const requiredCents = control.limits.minLiquidityReserveCents + currentCents;
  if (freeCents === null) reasons.add("liquidity_unknown");
  else if (freeCents < requiredCents) reasons.add("liquidity_insufficient");

  const ordered = CONTROL_REASONS.filter((r) => reasons.has(r));
  const hard = ordered.some((r) => HARD_REASONS.has(r));
  const allowed = input.automatic ? ordered.length === 0 : !hard;
  return {
    purchaseOrderId: row.po.id,
    allowed,
    requiresApproval: !allowed && !hard,
    reasons: ordered,
    automatic: input.automatic,
    mode: control.mode,
    checkedAt: now,
    amounts: { storedCents, currentCents, revenueNetCents, contributionCents, orderContributionCents: orderContribution, pricingContributionCents },
    spend: {
      todayCents: spend.todayCents,
      monthCents: spend.monthCents,
      dailyLimitCents: control.limits.dailySpendCents,
      monthlyLimitCents: control.limits.monthlySpendCents,
      maxPerOrderCents: control.limits.maxPurchaseOrderCents,
    },
    liquidity: { freeCents, requiredCents, minReserveCents: control.limits.minLiquidityReserveCents },
    items,
    notes,
  };
}

/** Offene (nicht uebermittelte) Lieferantenbestellungen offener Kundenbestellungen. */
export async function countPendingPurchaseOrders(): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(purchaseOrders)
    .innerJoin(orders, eq(orders.id, purchaseOrders.orderId))
    .where(and(inArray(purchaseOrders.status, ["pending", "failed"]), notInArray(orders.status, ["cancelled", "refunded"])));
  return Number(row?.n ?? 0);
}
