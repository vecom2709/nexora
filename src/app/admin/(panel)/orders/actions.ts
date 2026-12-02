"use server";

import {
  formValues,
  idField,
  ORDER_CANCEL_FIELDS,
  ORDER_NOTE_FIELDS,
  orderCancelFormSchema,
  orderNoteFormSchema,
  REFUND_FIELDS,
  refundFormSchema,
} from "@/components/admin/commerce/lib/forms";
import { permissionAction } from "@/components/admin/commerce/lib/guard";
import { revalidateAdmin } from "@/components/admin/commerce/lib/revalidate";
import { isLocale, DEFAULT_LOCALE } from "@/lib/countries";
import type { ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { audit } from "@/server/auth";
import { DomainError } from "@/server/contracts";
import { enqueueJob } from "@/server/jobs";
import { adminCancelOrder, adminGetOrder, markDelivered, setInternalNote } from "@/server/orders";
import { refundOrder } from "@/server/payments";

type Result = ActionResult<unknown>;

function revalidateOrder(orderId: string): void {
  revalidateAdmin(ADMIN_ROUTES.orders, `${ADMIN_ROUTES.orders}/${orderId}`, ADMIN_ROUTES.dashboard);
}

async function loadOrder(orderId: string) {
  const detail = await adminGetOrder(orderId);
  if (!detail) throw new DomainError("order_not_found", "Die Bestellung wurde nicht gefunden.");
  return detail;
}

/**
 * Erstattung (Teil- oder Vollbetrag) ueber Stripe anstossen - Berechtigung refunds.create. Den erstattbaren Betrag
 * prueft das Zahlungsmodul unter Zeilensperre; der Abschluss kommt ueber den Stripe-Webhook.
 */
export async function refundOrderAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return permissionAction("refunds.create", async (actor) => {
    const input = refundFormSchema.parse(formValues(formData, REFUND_FIELDS));
    const { order } = await loadOrder(input.orderId);
    const { refundId } = await refundOrder({ orderId: order.id, amountCents: input.amountCents, reason: input.reason, actorId: actor.id });
    await audit({
      action: "order.refund_requested",
      entity: "order",
      entityId: order.id,
      data: { number: order.number, refundId, amountCents: input.amountCents, reason: input.reason },
      actor,
    });
    revalidateOrder(order.id);
    return null;
  });
}

/** Stornieren: unbezahlt sofort, bezahlt nur nach vollstaendiger Erstattung und vor dem Versand (prueft das Modul). */
export async function cancelOrderAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return permissionAction("orders.write", async (actor) => {
    const input = orderCancelFormSchema.parse(formValues(formData, ORDER_CANCEL_FIELDS));
    const { order } = await loadOrder(input.orderId);
    await adminCancelOrder(order.id, input.reason === "" ? undefined : input.reason);
    await audit({
      action: "order.cancelled",
      entity: "order",
      entityId: order.id,
      data: { number: order.number, previousStatus: order.status, reason: input.reason === "" ? null : input.reason },
      actor,
    });
    revalidateOrder(order.id);
    return null;
  });
}

export async function markDeliveredAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return permissionAction("orders.write", async (actor) => {
    const orderId = idField.parse(formValues(formData, ["orderId"]).orderId);
    const { order } = await loadOrder(orderId);
    if (order.shippedAt === null) {
      throw new DomainError("invalid_transition", "Die Bestellung ist noch nicht versendet und kann nicht als zugestellt markiert werden.");
    }
    await markDelivered(order.id);
    await audit({ action: "order.marked_delivered", entity: "order", entityId: order.id, data: { number: order.number }, actor });
    revalidateOrder(order.id);
    return null;
  });
}

export async function saveOrderNoteAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return permissionAction("orders.write", async (actor) => {
    const input = orderNoteFormSchema.parse(formValues(formData, ORDER_NOTE_FIELDS));
    const { order } = await loadOrder(input.orderId);
    await setInternalNote(order.id, input.note === "" ? null : input.note);
    // Der Inhalt der Notiz gehoert nicht ins Protokoll, nur die Tatsache der Aenderung.
    await audit({
      action: "order.note_updated",
      entity: "order",
      entityId: order.id,
      data: { number: order.number, length: input.note.length },
      actor,
    });
    revalidateOrder(order.id);
    return null;
  });
}

/**
 * Bestellbestaetigung erneut senden (Job email.send). Empfaenger und Sprache stammen aus der Bestellung,
 * nicht aus dem Formular. Hoechstens einmal je Minute und Bestellung.
 */
export async function resendConfirmationAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return permissionAction("orders.write", async (actor) => {
    const orderId = idField.parse(formValues(formData, ["orderId"]).orderId);
    const { order } = await loadOrder(orderId);
    if (order.paidAt === null) {
      throw new DomainError("order_not_paid", "Die Bestellbestätigung wird erst nach Zahlungseingang versendet.");
    }
    const minute = Math.floor(Date.now() / 60_000);
    await enqueueJob(
      "email.send",
      {
        to: order.email,
        template: "order_confirmation",
        locale: isLocale(order.locale) ? order.locale : DEFAULT_LOCALE,
        data: { orderId: order.id },
        entity: "order",
        entityId: order.id,
      },
      { dedupeKey: `resend:order_confirmation:${order.id}:${minute}` },
    );
    await audit({ action: "order.confirmation_resent", entity: "order", entityId: order.id, data: { number: order.number }, actor });
    revalidateOrder(order.id);
    return null;
  });
}
