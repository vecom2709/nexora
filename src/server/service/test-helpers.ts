/**
 * Nur fuer Tests (service, assistant): Ersatz fuer Nachbarmodule und Testdaten direkt in der Testdatenbank.
 */
import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, type DbOrTx } from "@/db";
import { jobs, orderItems, orders, payments, products, refunds, shipments, users, variants } from "@/db/schema";

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function authMock() {
  return {
    hashToken: (token: string) => sha256(token),
    randomToken: (bytes = 32) => randomBytes(bytes).toString("base64url"),
  };
}

export const recurring: string[] = [];

export function jobsMock() {
  return {
    registerRecurringTask: (name: string) => {
      recurring.push(name);
    },
    async enqueueJob(type: string, payload: Record<string, unknown>, opts?: { runAt?: Date; dedupeKey?: string; maxAttempts?: number; tx?: DbOrTx }): Promise<void> {
      const db = opts?.tx ?? (await getDb());
      await db
        .insert(jobs)
        .values({ type, payload, runAt: opts?.runAt ?? new Date(), dedupeKey: opts?.dedupeKey ?? null, maxAttempts: opts?.maxAttempts ?? 8 })
        .onConflictDoNothing();
    },
  };
}

export const notifyCalls: { kind: string; data: Record<string, unknown> }[] = [];

export function notifyMock() {
  return {
    async notifyAdmin(kind: string, data: Record<string, unknown>) {
      notifyCalls.push({ kind, data });
      return { telegram: "not_connected" as const, email: "disabled" as const };
    },
  };
}

export const refundCalls: { orderId: string; amountCents: number; reason?: string }[] = [];

/** Ersatz fuer payments.refundOrder: legt eine offene Erstattung an (Abschluss kaeme per Webhook). */
export function paymentsMock() {
  return {
    async refundOrder(input: { orderId: string; amountCents: number; reason?: string; actorId?: string | null }): Promise<{ refundId: string }> {
      refundCalls.push({ orderId: input.orderId, amountCents: input.amountCents, reason: input.reason });
      const db = await getDb();
      const [row] = await db.insert(refunds).values({ orderId: input.orderId, amountCents: input.amountCents, status: "pending", reason: input.reason ?? null }).returning({ id: refunds.id });
      return { refundId: row!.id };
    },
  };
}

let counter = 0;

export async function createUser(opts: { role?: (typeof users.$inferInsert)["role"]; email?: string; name?: string } = {}): Promise<{ id: string; email: string }> {
  counter += 1;
  const db = await getDb();
  const email = opts.email ?? `kunde${counter}@example.com`;
  const [row] = await db.insert(users).values({ email, role: opts.role ?? "customer", name: opts.name ?? `Kunde ${counter}` }).returning({ id: users.id, email: users.email });
  return row!;
}

const ADDRESS = { name: "Mario Rossi", line1: "Via Roma 1", postalCode: "20121", city: "Milano", province: "MI", country: "IT" };

export type TestOrder = { id: string; number: string; accessToken: string; itemIds: string[]; email: string };

/**
 * Bestellung mit Positionen direkt in der Datenbank. Standard: 2 Positionen (2 x 20,00 EUR und 1 x 10,00 EUR brutto),
 * 5,00 EUR Versand brutto, Summe 55,00 EUR, bezahlt.
 */
export async function createOrder(
  opts: {
    userId?: string | null;
    email?: string;
    status?: (typeof orders.$inferInsert)["status"];
    deliveredAt?: Date | null;
    shippedAt?: Date | null;
    paid?: boolean;
    discountNetCents?: number;
    totalCents?: number;
    locale?: string;
    variantId?: string | null;
  } = {},
): Promise<TestOrder> {
  counter += 1;
  const db = await getDb();
  const accessToken = randomBytes(24).toString("base64url");
  const number = `O-2026-${String(900000 + counter).padStart(6, "0")}`;
  const email = opts.email ?? `kunde${counter}@example.com`;
  const paid = opts.paid ?? true;
  const [order] = await db
    .insert(orders)
    .values({
      number,
      userId: opts.userId ?? null,
      email,
      status: opts.status ?? (paid ? "delivered" : "pending_payment"),
      locale: opts.locale ?? "it",
      billingAddress: ADDRESS,
      shippingAddress: ADDRESS,
      itemsNetCents: 4098,
      shippingNetCents: 410,
      discountNetCents: opts.discountNetCents ?? 0,
      taxCents: 992,
      totalCents: opts.totalCents ?? 5500,
      taxCountry: "IT",
      taxRegime: "ordinario",
      taxTreatment: "domestic",
      accessTokenHash: sha256(accessToken),
      termsAcceptedAt: new Date(),
      stripePaymentIntentId: paid ? `pi_${counter}` : null,
      paidAt: paid ? new Date() : null,
      shippedAt: opts.shippedAt ?? null,
      deliveredAt: opts.deliveredAt === undefined ? (paid ? new Date() : null) : opts.deliveredAt,
    })
    .returning({ id: orders.id });
  const items = await db
    .insert(orderItems)
    .values([
      { orderId: order!.id, sku: `A-${counter}`, name: "Lampada", quantity: 2, unitNetCents: 1639, unitGrossCents: 2000, vatRateBp: 2200, netCents: 3278, vatCents: 722, grossCents: 4000, position: 0, variantId: opts.variantId ?? null },
      { orderId: order!.id, sku: `B-${counter}`, name: "Cavo", quantity: 1, unitNetCents: 820, unitGrossCents: 1000, vatRateBp: 2200, netCents: 820, vatCents: 180, grossCents: 1000, position: 1 },
    ])
    .returning({ id: orderItems.id });
  if (paid) {
    await db.insert(payments).values({ orderId: order!.id, stripePaymentIntentId: `pi_${counter}`, amountCents: opts.totalCents ?? 5500, status: "succeeded", method: "card" });
  }
  return { id: order!.id, number, accessToken, itemIds: items.map((i) => i.id), email };
}

export async function addShipment(orderId: string, opts: { carrier?: string; trackingNumber?: string; trackingUrl?: string; deliveredAt?: Date | null } = {}): Promise<void> {
  const db = await getDb();
  await db.insert(shipments).values({ orderId, carrier: opts.carrier ?? null, trackingNumber: opts.trackingNumber ?? null, trackingUrl: opts.trackingUrl ?? null, deliveredAt: opts.deliveredAt ?? null });
}

export async function createVariantRow(stock = 5): Promise<string> {
  counter += 1;
  const db = await getDb();
  const [product] = await db.insert(products).values({ slug: `p-${counter}`, status: "active", vatClass: "standard" }).returning({ id: products.id });
  const [variant] = await db
    .insert(variants)
    .values({ productId: product!.id, sku: `V-${counter}`, title: "Standard", priceCents: 2000, costCents: 800, stock, supplierSku: `S-${counter}`, weightGrams: 100 })
    .returning({ id: variants.id });
  return variant!.id;
}

export async function stockOf(variantId: string): Promise<number> {
  const db = await getDb();
  return (await db.select({ stock: variants.stock }).from(variants).where(eq(variants.id, variantId)))[0]!.stock;
}

export async function emailJobs(kind?: string) {
  const db = await getDb();
  const rows = await db.select().from(jobs).where(eq(jobs.type, "email.send"));
  return rows.filter((row) => !kind || (row.payload as { data?: { kind?: string } }).data?.kind === kind);
}
