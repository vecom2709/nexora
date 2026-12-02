import "server-only";
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { stringify } from "csv-stringify/sync";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { orderItems, orders, purchaseOrderItems, purchaseOrders, shipments, suppliers, users, type AddressSnapshot } from "@/db/schema";
import { recordLedgerEntry } from "@/server/accounting";
import { DomainError } from "@/server/contracts";
import { enqueueJob } from "@/server/jobs";
import { nextNumber, reevaluateShipmentState } from "@/server/orders";
import { getSettings } from "@/server/settings";
import { getAdapter, hasAdapter, resolveOrderChannel } from "./adapters";
import type { PurchaseOrderPayload, SupplierAdapter, SupplierRow } from "./adapters/types";
import { decryptCredentials, errorMessage, parseInput, uuidSchema } from "./shared";

export type PurchaseOrderRow = typeof purchaseOrders.$inferSelect;
export type PurchaseOrderStatus = PurchaseOrderRow["status"];

const PO_STATUSES = ["pending", "sent", "confirmed", "shipped", "delivered", "cancelled", "failed"] as const;
/** Status, in denen eine PO noch nicht an den Lieferanten uebermittelt wurde. */
const UNSENT: PurchaseOrderStatus[] = ["pending", "failed"];
const NOT_PAYABLE_ORDER_STATUSES = ["pending_payment", "cancelled", "refunded"];
/** Kundenbestellungen in diesen Status werden nicht mehr beliefert. */
const CLOSED_ORDER_STATUSES: string[] = ["cancelled", "refunded"];

async function loadPurchaseOrder(db: DbOrTx, purchaseOrderId: string): Promise<{ po: PurchaseOrderRow; supplier: SupplierRow }> {
  const id = parseInput(uuidSchema, purchaseOrderId);
  const [row] = await db
    .select({ po: purchaseOrders, supplier: suppliers })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
    .where(eq(purchaseOrders.id, id))
    .limit(1);
  if (!row) throw new DomainError("purchase_order_not_found", `Lieferantenbestellung ${id} nicht gefunden`, { purchaseOrderId: id });
  return row;
}

async function loadPayload(db: DbOrTx, po: PurchaseOrderRow): Promise<PurchaseOrderPayload> {
  const [order] = await db
    .select({ shippingAddress: orders.shippingAddress, currency: orders.currency })
    .from(orders)
    .where(eq(orders.id, po.orderId))
    .limit(1);
  if (!order) throw new DomainError("order_not_found", `Bestellung zu ${po.number} nicht gefunden`, { orderId: po.orderId });
  const items = await db
    .select({
      supplierSku: purchaseOrderItems.supplierSku,
      name: purchaseOrderItems.name,
      quantity: purchaseOrderItems.quantity,
      unitCostCents: purchaseOrderItems.unitCostCents,
    })
    .from(purchaseOrderItems)
    .where(eq(purchaseOrderItems.purchaseOrderId, po.id))
    .orderBy(asc(purchaseOrderItems.supplierSku), asc(purchaseOrderItems.id));
  return {
    id: po.id,
    number: po.number,
    supplierReference: po.supplierReference,
    createdAt: po.createdAt,
    currency: order.currency,
    shippingAddress: order.shippingAddress,
    items,
    costCents: po.costCents,
  };
}

/* ------------------------------------------------------------------ */
/* Anlage                                                              */
/* ------------------------------------------------------------------ */

/**
 * Teilt eine bezahlte Bestellung nach Lieferant auf und legt je Lieferant genau eine PO an (idempotent).
 * Positionen ohne Lieferant loesen eine Hinweis-Mail an die Verwaltung aus. Der Status der
 * Kundenbestellung wird hier nicht veraendert.
 */
export async function createPurchaseOrdersForOrder(orderId: string): Promise<{ purchaseOrderIds: string[] }> {
  const id = parseInput(uuidSchema, orderId);
  const db = await getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!order) throw new DomainError("order_not_found", `Bestellung ${id} nicht gefunden`, { orderId: id });
  if (!order.paidAt || NOT_PAYABLE_ORDER_STATUSES.includes(order.status)) {
    throw new DomainError("order_not_paid", `Bestellung ${order.number} ist nicht bezahlt (Status ${order.status})`, { orderId: id, status: order.status });
  }
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, id)).orderBy(asc(orderItems.sku), asc(orderItems.id));
  const supplierIds = [...new Set(items.map((i) => i.supplierId).filter((s): s is string => s !== null))];
  const supplierRows = supplierIds.length > 0 ? await db.select().from(suppliers).where(inArray(suppliers.id, supplierIds)) : [];
  const supplierById = new Map(supplierRows.map((s) => [s.id, s]));

  const groups = new Map<string, typeof items>();
  const unassigned: typeof items = [];
  for (const item of items) {
    const supplier = item.supplierId ? supplierById.get(item.supplierId) : undefined;
    if (!supplier) {
      unassigned.push(item);
      continue;
    }
    const list = groups.get(supplier.id) ?? [];
    list.push(item);
    groups.set(supplier.id, list);
  }
  const orderedGroups = [...groups.entries()].sort(([a], [b]) => (supplierById.get(a)?.code ?? "").localeCompare(supplierById.get(b)?.code ?? ""));

  // Einstellungen vor der Transaktion lesen (eigene Verbindung).
  const settings = await getSettings();
  const adminEmail = settings.shop.supportEmail.trim() || settings.company.email.trim();

  const purchaseOrderIds = await db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: purchaseOrders.id, supplierId: purchaseOrders.supplierId })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.orderId, id));
    const existingBySupplier = new Map(existing.map((e) => [e.supplierId, e.id]));
    const ids: string[] = existing.map((e) => e.id);

    for (const [supplierId, groupItems] of orderedGroups) {
      if (existingBySupplier.has(supplierId)) continue;
      const supplier = supplierById.get(supplierId);
      if (!supplier) continue;
      const number = await nextNumber(tx, "purchase_order");
      const costCents = groupItems.reduce((sum, i) => sum + i.unitCostCents * i.quantity, 0);
      const [created] = await tx
        .insert(purchaseOrders)
        .values({ number, supplierId, orderId: id, costCents })
        .onConflictDoNothing({ target: [purchaseOrders.orderId, purchaseOrders.supplierId] })
        .returning({ id: purchaseOrders.id });
      if (!created) {
        // Parallel bereits angelegt: vorhandene PO verwenden.
        const [other] = await tx
          .select({ id: purchaseOrders.id })
          .from(purchaseOrders)
          .where(and(eq(purchaseOrders.orderId, id), eq(purchaseOrders.supplierId, supplierId)))
          .limit(1);
        if (other) ids.push(other.id);
        continue;
      }
      await tx.insert(purchaseOrderItems).values(
        groupItems.map((i) => ({
          purchaseOrderId: created.id,
          orderItemId: i.id,
          // Ohne gepflegte Lieferanten-SKU gilt die eigene Artikelnummer als Bestellnummer beim Lieferanten.
          supplierSku: i.supplierSku && i.supplierSku.trim() !== "" ? i.supplierSku : i.sku,
          name: i.variantTitle ? `${i.name} - ${i.variantTitle}` : i.name,
          quantity: i.quantity,
          unitCostCents: i.unitCostCents,
        })),
      );
      ids.push(created.id);
      if (supplier.autoForward && supplier.active) {
        await enqueueJob(
          "supplier.send_purchase_order",
          { purchaseOrderId: created.id },
          { dedupeKey: `supplier.send_purchase_order:${created.id}`, tx },
        );
      }
    }

    if (unassigned.length > 0 && adminEmail !== "") {
      await enqueueJob(
        "email.send",
        {
          to: adminEmail,
          template: "admin_alert",
          locale: settings.shop.defaultLocale,
          data: {
            // Titel und Erlaeuterung liefert das Template in der Shopsprache (email/alerts.ts).
            kind: "order_items_without_supplier",
            orderId: id,
            orderNumber: order.number,
            items: unassigned.map((i) => ({ sku: i.sku, name: i.name, variantTitle: i.variantTitle, quantity: i.quantity })),
          },
          entity: "order",
          entityId: id,
        },
        { dedupeKey: `admin_alert:order_items_without_supplier:${id}`, tx },
      );
    }
    return ids;
  });
  if (unassigned.length > 0 && adminEmail === "") {
    console.warn(`[suppliers] Bestellung ${order.number}: ${unassigned.length} Position(en) ohne Lieferant, aber keine Verwaltungs-E-Mail hinterlegt.`);
  }
  return { purchaseOrderIds };
}

/* ------------------------------------------------------------------ */
/* Uebermittlung                                                       */
/* ------------------------------------------------------------------ */

/**
 * Setzt eine noch nicht uebermittelte PO auf "sent" und verbucht die Lieferantenkosten.
 * Gibt false zurueck, wenn die PO inzwischen nicht mehr offen ist (parallele Verarbeitung).
 */
export async function markSentInTx(
  tx: DbOrTx,
  po: PurchaseOrderRow,
  supplier: SupplierRow,
  via: "api" | "email" | "manual",
  extra: { supplierReference?: string | null; shippingCostCents?: number | null } = {},
): Promise<boolean> {
  const now = new Date();
  const shippingCostCents =
    extra.shippingCostCents != null && Number.isInteger(extra.shippingCostCents) && extra.shippingCostCents >= 0
      ? extra.shippingCostCents
      : po.shippingCostCents;
  const reference = extra.supplierReference?.trim() ? extra.supplierReference.trim() : po.supplierReference;
  const updated = await tx
    .update(purchaseOrders)
    .set({ status: "sent", sentAt: now, sentVia: via, supplierReference: reference, shippingCostCents, lastError: null, updatedAt: now })
    .where(and(eq(purchaseOrders.id, po.id), inArray(purchaseOrders.status, UNSENT)))
    .returning({ id: purchaseOrders.id });
  if (updated.length === 0) return false;
  const total = po.costCents + shippingCostCents;
  if (total !== 0) {
    await recordLedgerEntry(
      {
        date: now,
        type: "supplier_cost",
        description: `Wareneinkauf ${po.number} (${supplier.name})`,
        amountCents: -total,
        country: supplier.country,
        orderId: po.orderId,
        purchaseOrderId: po.id,
        dedupeKey: `supplier_cost:${po.id}`,
      },
      tx,
    );
  }
  return true;
}

/** Control Center erst bei Bedarf laden (keine Job-Registrierung, kein Importzyklus). */
async function loadControlGate() {
  return import("@/server/control/gate");
}
async function loadControlEvents() {
  return import("@/server/control/events");
}

export type SendPurchaseOrderOptions = {
  /**
   * true (Standard) = automatische Uebermittlung (Job, Autopilot): jede Pruefung des Control Centers muss bestehen,
   * sonst bleibt die PO offen (Grund in lastError, Ereignis, Benachrichtigung).
   * false = ein Mensch gibt in der Verwaltung frei: nur der Not-Aus sperrt; uebergangene Hinweise werden protokolliert.
   */
  automatic?: boolean;
  actorId?: string | null;
};

const sendOptionsSchema = z.object({ automatic: z.boolean().default(true), actorId: uuidSchema.nullish() }).prefault({});

/** Praefix der Sperrgruende in lastError (die Verwaltung uebersetzt die Codes). */
export const CONTROL_ERROR_PREFIX = "control:";

/**
 * Uebermittelt die PO an den Lieferanten (API-Adapter, E-Mail oder manuell).
 * Vor jeder Uebermittlung prueft das Control Center (checkPurchaseOrderAllowed): Not-Aus, Modus, Bestand, Einkaufspreis,
 * Deckungsbeitrag, Liquiditaet, Limits. Ablehnung: die PO bleibt offen, der Grund steht in lastError
 * ("control: reason1, reason2"), dazu ein control_event und eine Benachrichtigung; kein Fehler (der Job wiederholt nicht).
 * Bereits uebermittelte oder stornierte POs werden nicht erneut gesendet. Manuelle Lieferanten:
 * die PO bleibt "pending" und wird ueber markPurchaseOrderSentManually abgeschlossen.
 * Bei Fehlern der Uebermittlung wird lastError gespeichert und der Fehler weitergereicht (der Job wiederholt).
 */
export async function sendPurchaseOrder(purchaseOrderId: string, options?: SendPurchaseOrderOptions): Promise<void> {
  const opts = parseInput(sendOptionsSchema, options ?? {});
  const db = await getDb();
  const { po, supplier } = await loadPurchaseOrder(db, purchaseOrderId);
  if (!UNSENT.includes(po.status)) return;

  // Stornierte oder vollstaendig erstattete Kundenbestellung: nichts mehr an den Lieferanten uebermitteln.
  const [customerOrder] = await db.select({ status: orders.status, number: orders.number }).from(orders).where(eq(orders.id, po.orderId)).limit(1);
  if (customerOrder && CLOSED_ORDER_STATUSES.includes(customerOrder.status)) {
    await db
      .update(purchaseOrders)
      .set({ status: "cancelled", cancelReason: `order_${customerOrder.status}`, lastError: null, updatedAt: new Date() })
      .where(and(eq(purchaseOrders.id, po.id), inArray(purchaseOrders.status, UNSENT)));
    return;
  }

  // Manueller Bestellweg: es wird nichts uebermittelt (die Verwaltung bestellt von Hand) - keine Pruefung noetig.
  let manualChannel = false;
  try {
    manualChannel = resolveOrderChannel(supplier).via === "manual";
  } catch {
    // Fehlkonfiguration (Adapter fehlt) meldet der Uebermittlungsversuch unten.
  }

  // Control Center: Pruefung vor JEDER Uebermittlung (ausserhalb jeder Transaktion).
  const { recordEvent } = await loadControlEvents();
  const check = manualChannel ? null : await (await loadControlGate()).checkPurchaseOrderAllowed({ purchaseOrderId: po.id, automatic: opts.automatic });
  if (check && !check.allowed) {
    const reasonText = `${CONTROL_ERROR_PREFIX} ${check.reasons.join(", ")}`;
    await db
      .update(purchaseOrders)
      .set({ lastError: reasonText.slice(0, 2000), updatedAt: new Date() })
      .where(and(eq(purchaseOrders.id, po.id), inArray(purchaseOrders.status, UNSENT)));
    const data = {
      purchaseOrderId: po.id,
      number: po.number,
      supplier: supplier.name,
      reasons: check.reasons,
      automatic: opts.automatic,
      requiresApproval: check.requiresApproval,
      amountCents: check.amounts.currentCents,
      contributionCents: check.amounts.contributionCents,
      freeCents: check.liquidity.freeCents,
    };
    await recordEvent({
      kind: "purchase_order.blocked",
      severity: check.reasons.includes("killswitch_purchase_orders") ? "critical" : "warning",
      message: `Lieferantenbestellung ${po.number} nicht uebermittelt: ${check.reasons.join(", ")}`,
      data,
      entity: "purchase_order",
      entityId: po.id,
      actorId: opts.actorId ?? null,
    });
    await gateNotify("purchase_order_blocked", data);
    // Manuelle Freigabe trotz Not-Aus: der Verwaltung den Grund als Fehler zeigen.
    if (!opts.automatic) {
      throw new DomainError("control_killswitch_active", "Not-Aus fuer Lieferantenbestellungen ist aktiv.", { reasons: check.reasons, purchaseOrderId: po.id });
    }
    return;
  }

  let sent = false;
  try {
    const channel = resolveOrderChannel(supplier);
    const settings = await getSettings();
    const payload = await loadPayload(db, po);
    if (payload.items.length === 0) throw new DomainError("purchase_order_empty", `Lieferantenbestellung ${po.number} hat keine Positionen`);
    const base = { supplier, defaultLocale: settings.shop.defaultLocale };
    if (channel.adapter.submitInTransaction) {
      await db.transaction(async (tx) => {
        const result = await channel.adapter.submitOrder({ ...base, credentials: null, tx }, payload);
        if (result.status === "sent") sent = await markSentInTx(tx, po, supplier, channel.via, result);
      });
    } else {
      const result = await channel.adapter.submitOrder({ ...base, credentials: decryptCredentials(supplier) }, payload);
      if (result.status === "sent") sent = await db.transaction((tx) => markSentInTx(tx, po, supplier, channel.via, result));
    }
  } catch (e) {
    await db
      .update(purchaseOrders)
      .set({ status: "failed", lastError: errorMessage(e).slice(0, 2000), updatedAt: new Date() })
      .where(and(eq(purchaseOrders.id, po.id), inArray(purchaseOrders.status, UNSENT)));
    throw e;
  }
  if (sent && check) {
    const overridden = !opts.automatic && check.reasons.length > 0;
    await recordEvent({
      kind: opts.automatic ? "purchase_order.auto_sent" : overridden ? "purchase_order.manual_override" : "purchase_order.sent",
      severity: overridden ? "warning" : "info",
      message: opts.automatic
        ? `Lieferantenbestellung ${po.number} automatisch uebermittelt`
        : overridden
          ? `Lieferantenbestellung ${po.number} trotz Hinweisen freigegeben: ${check.reasons.join(", ")}`
          : `Lieferantenbestellung ${po.number} manuell uebermittelt`,
      data: { purchaseOrderId: po.id, number: po.number, reasons: check.reasons, amountCents: check.amounts.currentCents, mode: check.mode },
      entity: "purchase_order",
      entityId: po.id,
      actorId: opts.actorId ?? null,
    });
  }
}

async function gateNotify(kind: string, data: Record<string, unknown>): Promise<void> {
  const { notifyAdminSafely } = await import("@/server/control/deps");
  await notifyAdminSafely(kind, data);
}

/**
 * Verwaltung: Freigabe durch einen Menschen (Berechtigung purchase_orders.send prueft die Server Action).
 * Protokolliert die Freigabe mit dem aktuellen Pruefergebnis und uebermittelt danach (automatic = false).
 * Der Not-Aus sperrt auch hier (DomainError "control_killswitch_active").
 */
export async function approvePurchaseOrder(purchaseOrderId: string, actorId: string, note?: string | null): Promise<void> {
  const id = parseInput(uuidSchema, purchaseOrderId);
  const actor = parseInput(uuidSchema, actorId);
  const comment = parseInput(z.string().trim().max(500).nullish(), note) || null;
  const db = await getDb();
  const { po } = await loadPurchaseOrder(db, id);
  if (!UNSENT.includes(po.status)) {
    throw new DomainError("purchase_order_invalid_status", `Lieferantenbestellung ${po.number} ist nicht mehr offen (Status ${po.status})`, {
      purchaseOrderId: po.id,
      status: po.status,
    });
  }
  const gate = await loadControlGate();
  const check = await gate.checkPurchaseOrderAllowed({ purchaseOrderId: po.id, automatic: false });
  if (!check.allowed) {
    throw new DomainError("control_killswitch_active", "Not-Aus fuer Lieferantenbestellungen ist aktiv.", { reasons: check.reasons, purchaseOrderId: po.id });
  }
  const { recordEvent } = await loadControlEvents();
  await recordEvent({
    kind: "purchase_order.approved",
    severity: check.reasons.length > 0 ? "warning" : "info",
    message: `Lieferantenbestellung ${po.number} freigegeben${check.reasons.length > 0 ? ` (Hinweise: ${check.reasons.join(", ")})` : ""}`,
    data: { purchaseOrderId: po.id, number: po.number, reasons: check.reasons, note: comment, amountCents: check.amounts.currentCents },
    entity: "purchase_order",
    entityId: po.id,
    actorId: actor,
  });
  // Freigabe am Datensatz festhalten (approved_by nur, wenn der Akteur als Benutzer existiert - FK auf users).
  await db
    .update(purchaseOrders)
    .set({ approvedBy: sql`(select ${users.id} from ${users} where ${users.id} = ${actor})`, approvedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(purchaseOrders.id, po.id), inArray(purchaseOrders.status, UNSENT)));
  await sendPurchaseOrder(po.id, { automatic: false, actorId: actor });
}

/** Optionale Adapter-Faehigkeit: aktueller Bestand und Einkaufspreis je Lieferanten-SKU (live beim Lieferanten). */
type AvailabilityCapableAdapter = {
  checkAvailability?: (
    ctx: Parameters<SupplierAdapter["submitOrder"]>[0],
    items: { supplierSku: string; quantity: number }[],
  ) => Promise<{ supplierSku: string; stock: number | null; unitCostCents: number | null }[]>;
};

/**
 * Live-Bestand/-Preis fuer die Positionen einer PO, sofern der API-Adapter des Lieferanten checkAvailability anbietet.
 * null = keine Live-Abfrage moeglich (das Control Center nutzt dann den letzten Feedstand mit Alter).
 */
export async function fetchSupplierAvailability(
  purchaseOrderId: string,
): Promise<Map<string, { stock: number | null; unitCostCents: number | null }> | null> {
  const db = await getDb();
  const { po, supplier } = await loadPurchaseOrder(db, purchaseOrderId);
  if (supplier.type !== "api" || !supplier.adapter || !hasAdapter(supplier.adapter)) return null;
  const adapter = getAdapter(supplier.adapter) as SupplierAdapter & AvailabilityCapableAdapter;
  if (typeof adapter.checkAvailability !== "function") return null;
  const settings = await getSettings();
  const items = await db
    .select({ supplierSku: purchaseOrderItems.supplierSku, quantity: purchaseOrderItems.quantity })
    .from(purchaseOrderItems)
    .where(eq(purchaseOrderItems.purchaseOrderId, po.id));
  const result = await adapter.checkAvailability({ supplier, credentials: decryptCredentials(supplier), defaultLocale: settings.shop.defaultLocale }, items);
  const map = new Map<string, { stock: number | null; unitCostCents: number | null }>();
  for (const r of result) {
    const stock = typeof r.stock === "number" && Number.isInteger(r.stock) ? r.stock : null;
    const unitCostCents = typeof r.unitCostCents === "number" && Number.isInteger(r.unitCostCents) && r.unitCostCents >= 0 ? r.unitCostCents : null;
    map.set(r.supplierSku, { stock, unitCostCents });
  }
  return map;
}

const referenceSchema = z.string().trim().max(200).nullish();

/** Verwaltung: manuell beim Lieferanten bestellte PO als gesendet markieren (optional mit Auftragsnummer des Lieferanten). */
export async function markPurchaseOrderSentManually(purchaseOrderId: string, supplierReference?: string | null): Promise<void> {
  const reference = parseInput(referenceSchema, supplierReference) || null;
  const db = await getDb();
  const { po, supplier } = await loadPurchaseOrder(db, purchaseOrderId);
  if (po.status === "cancelled") {
    throw new DomainError("purchase_order_cancelled", `Lieferantenbestellung ${po.number} ist storniert`, { purchaseOrderId: po.id });
  }
  await db.transaction(async (tx) => {
    const marked = UNSENT.includes(po.status) ? await markSentInTx(tx, po, supplier, "manual", { supplierReference: reference }) : false;
    if (!marked && reference) {
      // Bereits uebermittelt: nur die Auftragsnummer des Lieferanten nachtragen.
      await tx.update(purchaseOrders).set({ supplierReference: reference, updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id));
    }
  });
}

/** Verwaltung: Auftragsbestaetigung des Lieferanten erfassen (sent -> confirmed). */
export async function markPurchaseOrderConfirmed(purchaseOrderId: string, supplierReference?: string | null): Promise<void> {
  const reference = parseInput(referenceSchema, supplierReference) || null;
  const db = await getDb();
  const { po } = await loadPurchaseOrder(db, purchaseOrderId);
  if (po.status === "confirmed" && !reference) return;
  if (po.status !== "sent" && po.status !== "confirmed") {
    throw new DomainError("purchase_order_invalid_status", `Lieferantenbestellung ${po.number} kann im Status ${po.status} nicht bestaetigt werden`, {
      purchaseOrderId: po.id,
      status: po.status,
    });
  }
  await db
    .update(purchaseOrders)
    .set({ status: "confirmed", supplierReference: reference ?? po.supplierReference, updatedAt: new Date() })
    .where(and(eq(purchaseOrders.id, po.id), inArray(purchaseOrders.status, ["sent", "confirmed"])));
}

/**
 * Verwaltung: PO stornieren (nur vor dem Versand). War sie bereits uebermittelt, werden die
 * verbuchten Lieferantenkosten im Journal ausgeglichen. Die Stornierung beim Lieferanten selbst
 * erfolgt ausserhalb des Systems. Nach dem Commit bewertet das Bestellmodul den Versandstand neu:
 * war die PO die letzte noch offene und sind alle anderen Sendungen erfasst, gilt die Bestellung als versendet.
 */
export async function cancelPurchaseOrder(purchaseOrderId: string, reason?: string | null): Promise<void> {
  const note = parseInput(z.string().trim().max(500).nullish(), reason) || null;
  const db = await getDb();
  const { po, supplier } = await loadPurchaseOrder(db, purchaseOrderId);
  if (po.status === "cancelled") {
    // Bereits storniert: die Neubewertung wird wiederholt (idempotent), falls sie beim ersten Mal scheiterte.
    await reevaluateShipmentState(po.orderId);
    return;
  }
  if (po.status === "shipped" || po.status === "delivered") {
    throw new DomainError("purchase_order_not_cancellable", `Lieferantenbestellung ${po.number} ist bereits versendet`, {
      purchaseOrderId: po.id,
      status: po.status,
    });
  }
  await db.transaction(async (tx) => {
    const now = new Date();
    const updated = await tx
      .update(purchaseOrders)
      .set({ status: "cancelled", cancelReason: note, lastError: null, updatedAt: now })
      .where(and(eq(purchaseOrders.id, po.id), inArray(purchaseOrders.status, ["pending", "failed", "sent", "confirmed"])))
      .returning({ id: purchaseOrders.id });
    if (updated.length === 0) {
      throw new DomainError("purchase_order_not_cancellable", `Lieferantenbestellung ${po.number} wurde zwischenzeitlich geaendert`, {
        purchaseOrderId: po.id,
      });
    }
    const total = po.costCents + po.shippingCostCents;
    if (po.sentAt && total !== 0) {
      await recordLedgerEntry(
        {
          date: now,
          type: "supplier_cost",
          description: `Storno Wareneinkauf ${po.number} (${supplier.name})`,
          amountCents: total,
          country: supplier.country,
          orderId: po.orderId,
          purchaseOrderId: po.id,
          dedupeKey: `supplier_cost_reversal:${po.id}`,
        },
        tx,
      );
    }
  });
  // Nach dem Commit: die Stornierung ist gespeichert; ein Fehler hier rollt sie nicht zurueck.
  await reevaluateShipmentState(po.orderId);
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

function decimal(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Schutz vor Formel-Injektion in Tabellenkalkulationen: Kundendaten, die wie eine Formel beginnen,
 * werden mit einem Apostroph entschaerft. Telefonnummern ("+39 ...") und Zahlen bleiben unveraendert.
 */
export function neutralizeCsvCell(value: string): string {
  const v = value.replace(/[\r\n\t]+/g, " ").trim();
  if (v === "") return "";
  const first = v.charAt(0);
  if (first === "=" || first === "@") return `'${v}`;
  if ((first === "+" || first === "-") && !/^[+-][\d\s().,/-]*$/.test(v)) return `'${v}`;
  return v;
}

/** Baut die Bestell-CSV aus den Daten einer PO (Semikolon-getrennt, UTF-8 mit BOM, CRLF). */
export function renderPurchaseOrderCsv(input: { number: string; date: Date; supplierName: string; payload: PurchaseOrderPayload }): string {
  const a: AddressSnapshot = input.payload.shippingAddress;
  const cell = (v: string | null | undefined) => neutralizeCsvCell(v ?? "");
  const rows: string[][] = [
    ["PO number", cell(input.number)],
    ["PO date", input.date.toISOString().slice(0, 10)],
    ["Supplier", cell(input.supplierName)],
    ["Currency", cell(input.payload.currency)],
    [],
    ["Ship to (end customer)"],
    ["Name", cell(a.name)],
    ["Company", cell(a.company)],
    ["Street", cell(a.line1)],
    ["Address line 2", cell(a.line2)],
    ["Postal code", cell(a.postalCode)],
    ["City", cell(a.city)],
    ["Province", cell(a.province)],
    ["Country", cell(a.country)],
    ["Phone", cell(a.phone)],
    [],
    ["Supplier SKU", "Description", "Quantity", "Unit cost"],
    ...input.payload.items.map((i) => [cell(i.supplierSku), cell(i.name), String(i.quantity), decimal(i.unitCostCents)]),
    [],
    ["Total cost", decimal(input.payload.costCents)],
  ];
  return `﻿${stringify(rows, { delimiter: ";", record_delimiter: "\r\n" })}`;
}

/** Bestell-CSV einer PO fuer den E-Mail-Anhang bzw. den Download in der Verwaltung. */
export async function buildPurchaseOrderCsv(purchaseOrderId: string): Promise<{ filename: string; content: string }> {
  const db = await getDb();
  const { po, supplier } = await loadPurchaseOrder(db, purchaseOrderId);
  const payload = await loadPayload(db, po);
  return {
    filename: `${po.number.replace(/[^A-Za-z0-9._-]+/g, "_")}.csv`,
    content: renderPurchaseOrderCsv({ number: po.number, date: po.createdAt, supplierName: supplier.name, payload }),
  };
}

/* ------------------------------------------------------------------ */
/* Verwaltung: Listen und Detail                                       */
/* ------------------------------------------------------------------ */

export type PurchaseOrderSummary = {
  id: string;
  number: string;
  status: PurchaseOrderStatus;
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  orderId: string;
  orderNumber: string;
  sentVia: string | null;
  sentAt: Date | null;
  supplierReference: string | null;
  costCents: number;
  shippingCostCents: number;
  lastError: string | null;
  /** Stornogrund (Verwaltung) bzw. "order_cancelled" / "order_refunded", wenn die Kundenbestellung geschlossen wurde. */
  cancelReason: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type PurchaseOrderDetail = PurchaseOrderSummary & {
  /** Uebermittlungsweg, der beim Senden verwendet wird. */
  channel: "api" | "email" | "manual" | null;
  shippingAddress: AddressSnapshot;
  items: { id: string; orderItemId: string; supplierSku: string; name: string; quantity: number; unitCostCents: number }[];
  shipments: { id: string; carrier: string | null; trackingNumber: string | null; trackingUrl: string | null; shippedAt: Date; deliveredAt: Date | null }[];
};

const listFilterSchema = z
  .object({
    status: z.union([z.enum(PO_STATUSES), z.array(z.enum(PO_STATUSES)).min(1)]).optional(),
    supplierId: uuidSchema.optional(),
    orderId: uuidSchema.optional(),
    /** Sucht in PO-Nummer, Bestellnummer und Auftragsnummer des Lieferanten. */
    search: z.string().trim().max(100).optional(),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(200).default(25),
  })
  .prefault({});

export type PurchaseOrderFilter = z.input<typeof listFilterSchema>;

const summaryColumns = {
  id: purchaseOrders.id,
  number: purchaseOrders.number,
  status: purchaseOrders.status,
  supplierId: purchaseOrders.supplierId,
  supplierCode: suppliers.code,
  supplierName: suppliers.name,
  orderId: purchaseOrders.orderId,
  orderNumber: orders.number,
  sentVia: purchaseOrders.sentVia,
  sentAt: purchaseOrders.sentAt,
  supplierReference: purchaseOrders.supplierReference,
  costCents: purchaseOrders.costCents,
  shippingCostCents: purchaseOrders.shippingCostCents,
  lastError: purchaseOrders.lastError,
  cancelReason: purchaseOrders.cancelReason,
  createdAt: purchaseOrders.createdAt,
  updatedAt: purchaseOrders.updatedAt,
};

export async function listPurchaseOrders(
  filter?: PurchaseOrderFilter,
): Promise<{ items: PurchaseOrderSummary[]; total: number; page: number; pageSize: number }> {
  const f = parseInput(listFilterSchema, filter);
  const db = await getDb();
  const conditions: SQL[] = [];
  if (f.status) conditions.push(inArray(purchaseOrders.status, Array.isArray(f.status) ? f.status : [f.status]));
  if (f.supplierId) conditions.push(eq(purchaseOrders.supplierId, f.supplierId));
  if (f.orderId) conditions.push(eq(purchaseOrders.orderId, f.orderId));
  if (f.search) {
    const pattern = `%${f.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const match = or(ilike(purchaseOrders.number, pattern), ilike(orders.number, pattern), ilike(purchaseOrders.supplierReference, pattern));
    if (match) conditions.push(match);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const [count] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(purchaseOrders)
    .innerJoin(orders, eq(purchaseOrders.orderId, orders.id))
    .where(where);
  const items = await db
    .select(summaryColumns)
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
    .innerJoin(orders, eq(purchaseOrders.orderId, orders.id))
    .where(where)
    .orderBy(desc(purchaseOrders.createdAt), desc(purchaseOrders.number))
    .limit(f.pageSize)
    .offset((f.page - 1) * f.pageSize);
  return { items, total: count?.total ?? 0, page: f.page, pageSize: f.pageSize };
}

export async function getPurchaseOrder(purchaseOrderId: string): Promise<PurchaseOrderDetail | null> {
  const id = parseInput(uuidSchema, purchaseOrderId);
  const db = await getDb();
  const [row] = await db
    .select({ ...summaryColumns, shippingAddress: orders.shippingAddress, supplier: suppliers })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
    .innerJoin(orders, eq(purchaseOrders.orderId, orders.id))
    .where(eq(purchaseOrders.id, id))
    .limit(1);
  if (!row) return null;
  const items = await db
    .select({
      id: purchaseOrderItems.id,
      orderItemId: purchaseOrderItems.orderItemId,
      supplierSku: purchaseOrderItems.supplierSku,
      name: purchaseOrderItems.name,
      quantity: purchaseOrderItems.quantity,
      unitCostCents: purchaseOrderItems.unitCostCents,
    })
    .from(purchaseOrderItems)
    .where(eq(purchaseOrderItems.purchaseOrderId, id))
    .orderBy(asc(purchaseOrderItems.supplierSku), asc(purchaseOrderItems.id));
  const shipmentRows = await db
    .select({
      id: shipments.id,
      carrier: shipments.carrier,
      trackingNumber: shipments.trackingNumber,
      trackingUrl: shipments.trackingUrl,
      shippedAt: shipments.shippedAt,
      deliveredAt: shipments.deliveredAt,
    })
    .from(shipments)
    .where(eq(shipments.purchaseOrderId, id))
    .orderBy(asc(shipments.shippedAt));
  let channel: PurchaseOrderDetail["channel"] = null;
  try {
    channel = resolveOrderChannel(row.supplier).via;
  } catch {
    // Adapter nicht (mehr) registriert: die Verwaltung zeigt die PO trotzdem an.
  }
  const { supplier: _supplier, ...summary } = row;
  void _supplier;
  return { ...summary, channel, items, shipments: shipmentRows };
}
