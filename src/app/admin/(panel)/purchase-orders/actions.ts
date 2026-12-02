"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { OPS_ACTION, formText, formUuid } from "@/components/admin/ops/server-helpers";
import { parseShipmentForm } from "@/components/admin/ops/shipment-input";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { audit, requirePermission } from "@/server/auth";
import { DomainError } from "@/server/contracts";
import { approvePurchaseOrder } from "@/server/suppliers/purchase-orders";
import {
  cancelPurchaseOrder,
  getPurchaseOrder,
  markPurchaseOrderConfirmed,
  markPurchaseOrderSentManually,
  recordShipment,
} from "@/server/suppliers";

type Result = ActionResult<unknown>;

const NOT_FOUND = "purchase_order_not_found";

function revalidate(purchaseOrderId: string, orderId?: string): void {
  revalidatePath(ADMIN_ROUTES.purchaseOrders);
  revalidatePath(`${ADMIN_ROUTES.purchaseOrders}/${purchaseOrderId}`);
  revalidatePath(ADMIN_ROUTES.orders);
  if (orderId) revalidatePath(`${ADMIN_ROUTES.orders}/${orderId}`);
}

/** Laedt die Lieferantenbestellung; die ID aus dem Formular wird nie ungeprueft weitergereicht. */
async function loadPurchaseOrder(formData: FormData) {
  const id = formUuid(formData, "id", NOT_FOUND);
  const purchaseOrder = await getPurchaseOrder(id);
  if (!purchaseOrder) throw new DomainError(NOT_FOUND);
  return purchaseOrder;
}

const referenceSchema = z.object({
  supplierReference: z.string().trim().max(200, "Höchstens 200 Zeichen."),
});

const approveSchema = z.object({ note: z.string().trim().max(500) });

/**
 * Freigabe durch einen Menschen und sofortige Uebermittlung an den Lieferanten (API-Adapter oder E-Mail mit CSV-Anhang).
 * Das Control Center prueft vorher erneut; nur der Not-Aus verhindert die Freigabe. Uebergangene Hinweise
 * (z. B. Liquiditaet, Preis gestiegen) werden mit der Freigabe protokolliert.
 * Scheitert die Uebermittlung, setzt das Modul den Status "fehlgeschlagen" und die Meldung erscheint hier.
 */
export async function sendPurchaseOrderAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("purchase_orders.send");
    const po = await loadPurchaseOrder(formData);
    if (po.status !== "pending" && po.status !== "failed") throw new DomainError("purchase_order_invalid_status");
    if (po.channel === "manual" || po.channel === null) throw new DomainError("purchase_order_manual_only");
    const { note } = approveSchema.parse({ note: formText(formData, "note") });
    try {
      await approvePurchaseOrder(po.id, actor.id, note || null);
    } catch (error) {
      await audit({
        action: "purchase_order.send_failed",
        entity: "purchase_order",
        entityId: po.id,
        data: { number: po.number, channel: po.channel, error: error instanceof Error ? error.message : String(error) },
        actor,
      });
      revalidate(po.id, po.orderId);
      throw error;
    }
    await audit({ action: "purchase_order.approved_sent", entity: "purchase_order", entityId: po.id, data: { number: po.number, channel: po.channel, note: note || null }, actor });
    revalidate(po.id, po.orderId);
  }, OPS_ACTION);
}

/** Markiert die Bestellung als von Hand beim Lieferanten aufgegeben bzw. traegt dessen Auftragsnummer nach. */
export async function markSentManuallyAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("purchase_orders.send");
    const po = await loadPurchaseOrder(formData);
    const unsent = po.status === "pending" || po.status === "failed";
    // Bereits uebermittelt: die Aktion traegt nur die Auftragsnummer nach - dann ist sie Pflicht.
    const schema = unsent
      ? referenceSchema
      : z.object({ supplierReference: z.string().trim().min(1, "Bitte die Auftragsnummer angeben.").max(200, "Höchstens 200 Zeichen.") });
    const { supplierReference } = schema.parse({ supplierReference: formText(formData, "supplierReference") });
    await markPurchaseOrderSentManually(po.id, supplierReference || null);
    await audit({
      action: po.status === "pending" || po.status === "failed" ? "purchase_order.marked_sent" : "purchase_order.reference_updated",
      entity: "purchase_order",
      entityId: po.id,
      data: { number: po.number, supplierReference: supplierReference || null },
      actor,
    });
    revalidate(po.id, po.orderId);
  }, OPS_ACTION);
}

/** Erfasst die Auftragsbestaetigung des Lieferanten. */
export async function confirmPurchaseOrderAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("suppliers.write");
    const po = await loadPurchaseOrder(formData);
    const { supplierReference } = referenceSchema.parse({ supplierReference: formText(formData, "supplierReference") });
    await markPurchaseOrderConfirmed(po.id, supplierReference || null);
    await audit({
      action: "purchase_order.confirmed",
      entity: "purchase_order",
      entityId: po.id,
      data: { number: po.number, supplierReference: supplierReference || po.supplierReference },
      actor,
    });
    revalidate(po.id, po.orderId);
  }, OPS_ACTION);
}

/** Erfasst eine Sendung; das Modul setzt die Bestellung auf "versendet" und stoesst die Versandmail an. */
export async function recordShipmentAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("suppliers.write");
    const po = await loadPurchaseOrder(formData);
    const input = parseShipmentForm(formData);
    const { shipmentId } = await recordShipment({ purchaseOrderId: po.id, ...input });
    await audit({
      action: "shipment.recorded",
      entity: "shipment",
      entityId: shipmentId,
      data: { purchaseOrderId: po.id, number: po.number, carrier: input.carrier, trackingNumber: input.trackingNumber, trackingUrl: input.trackingUrl },
      actor,
    });
    revalidate(po.id, po.orderId);
  }, OPS_ACTION);
}

const cancelSchema = z.object({ reason: z.string().trim().max(500, "Höchstens 500 Zeichen.") });

/** Storniert die Lieferantenbestellung im Shop (vor dem Versand). */
export async function cancelPurchaseOrderAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("suppliers.write");
    const po = await loadPurchaseOrder(formData);
    const { reason } = cancelSchema.parse({ reason: formText(formData, "reason") });
    await cancelPurchaseOrder(po.id, reason || null);
    await audit({
      action: "purchase_order.cancelled",
      entity: "purchase_order",
      entityId: po.id,
      data: { number: po.number, previousStatus: po.status, reason: reason || null },
      actor,
    });
    revalidate(po.id, po.orderId);
  }, OPS_ACTION);
}
