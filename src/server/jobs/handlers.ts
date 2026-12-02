import "server-only";
import { isLocale, DEFAULT_LOCALE } from "@/lib/countries";
import type { AccountingModule, CoreJobType, EmailModule, OrdersModule, PaymentsModule, SuppliersModule } from "@/server/contracts";
import type { JobHandler } from "./registry";

export type { JobContext, JobHandler } from "./registry";

/*
 * Fachmodule werden erst bei Ausfuehrung geladen (dynamischer Import): Diese Module reihen
 * selbst Jobs ein und importieren dafuer "@/server/jobs" - ein statischer Import waere ein Zyklus.
 */
async function loadAccounting(): Promise<Pick<AccountingModule, "issueDocumentForOrder" | "issueCreditNoteForRefund">> {
  return import("@/server/accounting");
}
async function loadSuppliers(): Promise<
  Pick<SuppliersModule, "createPurchaseOrdersForOrder" | "sendPurchaseOrder" | "syncSupplierFeed"> & {
    pollPurchaseOrderTracking(purchaseOrderId: string): Promise<number>;
  }
> {
  return import("@/server/suppliers");
}
async function loadPayments(): Promise<Pick<PaymentsModule, "syncPaymentFee">> {
  return import("@/server/payments");
}
async function loadOrders(): Promise<Pick<OrdersModule, "cancelUnpaidOrder" | "getOrderById">> {
  return import("@/server/orders");
}
async function loadEmail(): Promise<EmailModule> {
  return import("@/server/email");
}

/** Eingebaute Handler. Erweiterungs-Jobtypen (NEXORA) registrieren ihre Handler ueber ./registry.ts. */
export const handlers: { [K in CoreJobType]: JobHandler<K> } = {
  "invoice.issue": async ({ orderId }) => {
    const accounting = await loadAccounting();
    const { invoiceId } = await accounting.issueDocumentForOrder(orderId);

    // Nur echte Rechnungen werden per Mail zugestellt; Zahlungsbelege (receipt) nicht.
    const orders = await loadOrders();
    const order = await orders.getOrderById(orderId);
    const document = order?.invoices.find((inv) => inv.id === invoiceId);
    if (!order || document?.type !== "invoice") return;

    const { enqueueJob } = await import("./index");
    await enqueueJob(
      "email.send",
      {
        to: order.email,
        template: "invoice_available",
        locale: isLocale(order.locale) ? order.locale : DEFAULT_LOCALE,
        data: { orderId, invoiceId },
        entity: "invoice",
        entityId: invoiceId,
      },
      { dedupeKey: `email:invoice_available:${invoiceId}` },
    );
  },

  "invoice.credit_note": async ({ refundId }) => {
    const accounting = await loadAccounting();
    await accounting.issueCreditNoteForRefund(refundId);
  },

  "supplier.create_purchase_orders": async ({ orderId }) => {
    const suppliers = await loadSuppliers();
    await suppliers.createPurchaseOrdersForOrder(orderId);
  },

  "supplier.send_purchase_order": async ({ purchaseOrderId }) => {
    const suppliers = await loadSuppliers();
    await suppliers.sendPurchaseOrder(purchaseOrderId);
  },

  "supplier.sync_feed": async ({ supplierId }) => {
    const suppliers = await loadSuppliers();
    await suppliers.syncSupplierFeed(supplierId);
  },

  "supplier.poll_tracking": async ({ purchaseOrderId }) => {
    const suppliers = await loadSuppliers();
    await suppliers.pollPurchaseOrderTracking(purchaseOrderId);
  },

  "payments.sync_fee": async ({ paymentId }) => {
    const payments = await loadPayments();
    await payments.syncPaymentFee(paymentId);
  },

  "orders.cancel_unpaid": async ({ orderId }) => {
    const orders = await loadOrders();
    await orders.cancelUnpaidOrder(orderId, "timeout");
  },

  "email.send": async (message) => {
    const email = await loadEmail();
    await email.sendEmail(message);
  },

  "maintenance.cleanup": async () => {
    const { runCleanup } = await import("./maintenance");
    await runCleanup();
  },
};
