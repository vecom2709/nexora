"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { deleteCartToken, loadOrderForViewer, rateLimitByIp, readCartToken, requestLocale, runShopAction } from "@/components/shop/checkout/server";
import type { ActionResult } from "@/lib/ui/action";
import { getCart } from "@/server/checkout";
import { DomainError } from "@/server/contracts";
import { getOrderByAccessToken } from "@/server/orders";
import { createCheckoutSession, isStripeConfigured } from "@/server/payments";

/**
 * Server Actions der Bestellseite. Zugriff nur mit dem Zugriffstoken der Bestellung oder als angemeldeter
 * Besitzer - jede Action prueft das selbst. Keine Action markiert eine Bestellung als bezahlt; das macht
 * ausschliesslich der Stripe-Webhook.
 */

const orderNumberSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9-]+$/);
const tokenSchema = z.string().min(16).max(512);

const clearSchema = z.object({ number: orderNumberSchema, token: tokenSchema.nullish() });
const resumeSchema = z.object({ number: orderNumberSchema, token: tokenSchema });

/**
 * Entfernt das Warenkorb-Cookie, nachdem die Bestellung bezahlt ist. Den Warenkorb selbst leert der
 * Webhook (orders.markOrderPaid). Liegen inzwischen wieder Artikel im Warenkorb, bleibt das Cookie erhalten.
 */
export async function clearCartAfterPaymentAction(input: { number: string; token?: string | null }): Promise<ActionResult<{ cleared: boolean }>> {
  return runShopAction(async () => {
    await rateLimitByIp("order-view", 60, 60);
    const data = clearSchema.parse(input);
    const access = await loadOrderForViewer(data.number, data.token ?? null);
    if (!access) throw new DomainError("order_not_found", "Bestellung nicht gefunden");
    if (access.order.paidAt === null) return { cleared: false };

    const cartToken = await readCartToken();
    if (!cartToken) return { cleared: false };
    const cart = await getCart(cartToken, await requestLocale());
    if (cart && cart.lines.length > 0) return { cleared: false };

    await deleteCartToken();
    return { cleared: true };
  });
}

/**
 * Fuehrt eine noch unbezahlte Bestellung erneut zur Zahlungsseite (z. B. nach einem abgebrochenen Versuch).
 * Braucht das Zugriffstoken der Bestellung. Kehrt nur im Fehlerfall zurueck.
 */
export async function resumePaymentAction(input: { number: string; token: string }): Promise<ActionResult<never>> {
  const outcome = await runShopAction(async () => {
    await rateLimitByIp("order-pay", 10, 600);
    if (!isStripeConfigured()) throw new DomainError("stripe_not_configured", "Stripe ist nicht konfiguriert");
    const data = resumeSchema.parse(input);

    const order = await getOrderByAccessToken(data.number.toUpperCase(), data.token);
    if (!order) throw new DomainError("order_not_found", "Bestellung nicht gefunden");
    if (order.status !== "pending_payment") throw new DomainError("order_not_payable", "Bestellung wartet nicht auf Zahlung");

    const session = await createCheckoutSession({ orderId: order.id, accessToken: data.token });
    return { url: session.url };
  });

  if (!outcome.ok) return outcome;
  // Ausserhalb von runAction: redirect() wirft und beendet die Action mit der Weiterleitung zu Stripe.
  redirect(outcome.data.url);
}
