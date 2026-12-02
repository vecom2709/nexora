import "server-only";
import { DomainError } from "@/server/contracts";
import { enqueueJob } from "@/server/jobs";
import { unsupported, type SupplierAdapter } from "./types";

/**
 * Bestelluebermittlung per E-Mail: reiht die Bestell-Mail (Template supplier_purchase_order,
 * CSV-Anhang ueber buildPurchaseOrderCsv) an supplier.orderEmail ein.
 */
export const emailOrderAdapter: SupplierAdapter = {
  key: "email",
  capabilities: { catalog: false, orders: true, tracking: false },
  submitInTransaction: true,
  fetchCatalog: async () => {
    throw unsupported("email", "den Katalogabruf");
  },
  submitOrder: async (ctx, po) => {
    const to = ctx.supplier.orderEmail?.trim();
    if (!to) {
      throw new DomainError("supplier_order_email_missing", `Lieferant ${ctx.supplier.code}: keine Bestell-E-Mail-Adresse hinterlegt`, {
        supplierId: ctx.supplier.id,
      });
    }
    await enqueueJob(
      "email.send",
      {
        to,
        template: "supplier_purchase_order",
        locale: ctx.defaultLocale,
        data: { purchaseOrderId: po.id },
        entity: "purchase_order",
        entityId: po.id,
      },
      { dedupeKey: `email:supplier_purchase_order:${po.id}`, tx: ctx.tx },
    );
    return { status: "sent" };
  },
  fetchTracking: async () => {
    throw unsupported("email", "den Abruf von Sendungsdaten");
  },
};

/** Manuelle Bestellung: die PO bleibt offen und wird in der Verwaltung als gesendet markiert. */
export const manualOrderAdapter: SupplierAdapter = {
  key: "manual",
  capabilities: { catalog: false, orders: true, tracking: false },
  submitInTransaction: true,
  fetchCatalog: async () => {
    throw unsupported("manual", "den Katalogabruf");
  },
  submitOrder: async () => ({ status: "awaiting_manual" }),
  fetchTracking: async () => {
    throw unsupported("manual", "den Abruf von Sendungsdaten");
  },
};
