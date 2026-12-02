import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { invoices, ledgerEntries, orderItems, orders, payments, refunds, type AddressSnapshot, type TaxBreakdownLine } from "@/db/schema";
import { updateSettings } from "@/server/settings";

/** Hilfsfunktionen fuer die Tests des Buchhaltungsmoduls (legen Bestellungen direkt in der Testdatenbank an). */

export type SeedLine = { name?: string; sku?: string; qty: number; net: number; vat: number; rate: number };

export type SeedOrder = {
  treatment: string;
  regime: "forfettario" | "ordinario";
  taxCountry?: string;
  customerType?: "b2c" | "b2b";
  invoiceRequested?: boolean;
  items: SeedLine[];
  shipping?: { net: number; vat: number; rate: number };
  paid?: boolean;
  locale?: string;
  vatNumber?: string | null;
  codiceFiscale?: string | null;
  sdiCode?: string | null;
  pec?: string | null;
  billing?: Partial<AddressSnapshot>;
};

let sequence = 0;

export async function completeCompanyProfile(regime: "forfettario" | "ordinario" = "forfettario"): Promise<void> {
  await updateSettings({
    shop: { name: "Bottega Test" },
    company: {
      legalName: "Bottega Test di Mario Rossi",
      vatNumber: "01234567890",
      codiceFiscale: "RSSMRA80A01H501U",
      address: { line1: "Via Roma 1", postalCode: "20121", city: "Milano", province: "MI", country: "IT" },
      pec: "bottega@pec.example.it",
      email: "info@example.it",
      phone: "+39 02 1234567",
      reaNumber: "MI-1234567",
    },
    tax: { regime },
  });
}

export async function seedOrder(input: SeedOrder): Promise<{ orderId: string; number: string; totalCents: number }> {
  const db = await getDb();
  sequence += 1;
  const number = `O-2026-${String(sequence).padStart(6, "0")}`;
  const taxCountry = input.taxCountry ?? "IT";
  const billing: AddressSnapshot = {
    name: "Giulia Bianchi",
    line1: "Corso Italia 10",
    postalCode: "00184",
    city: "Roma",
    province: "RM",
    country: "IT",
    ...input.billing,
  };
  const groups = new Map<number, TaxBreakdownLine>();
  const add = (rate: number, net: number, vat: number): void => {
    const g = groups.get(rate) ?? { rateBp: rate, netCents: 0, vatCents: 0, grossCents: 0 };
    g.netCents += net;
    g.vatCents += vat;
    g.grossCents += net + vat;
    groups.set(rate, g);
  };
  for (const item of input.items) add(item.rate, item.net, item.vat);
  if (input.shipping) add(input.shipping.rate, input.shipping.net, input.shipping.vat);
  const breakdown = [...groups.values()].sort((a, b) => a.rateBp - b.rateBp);
  const itemsNet = input.items.reduce((s, i) => s + i.net, 0);
  const taxCents = breakdown.reduce((s, b) => s + b.vatCents, 0);
  const totalCents = breakdown.reduce((s, b) => s + b.grossCents, 0);
  const paid = input.paid ?? true;

  const [order] = await db
    .insert(orders)
    .values({
      number,
      email: "cliente@example.com",
      status: paid ? "paid" : "pending_payment",
      locale: input.locale ?? "it",
      customerType: input.customerType ?? "b2c",
      vatNumber: input.vatNumber ?? null,
      vatNumberValidated: input.treatment === "reverse_charge",
      codiceFiscale: input.codiceFiscale ?? null,
      sdiCode: input.sdiCode ?? null,
      pec: input.pec ?? null,
      invoiceRequested: input.invoiceRequested ?? false,
      billingAddress: billing,
      shippingAddress: billing,
      shippingMethodName: input.shipping ? "Corriere espresso" : null,
      itemsNetCents: itemsNet,
      shippingNetCents: input.shipping?.net ?? 0,
      discountNetCents: 0,
      taxCents,
      totalCents,
      taxCountry,
      taxRegime: input.regime,
      taxTreatment: input.treatment,
      taxBreakdown: breakdown,
      accessTokenHash: `hash-${sequence}`,
      termsAcceptedAt: new Date(),
      paidAt: paid ? new Date() : null,
    })
    .returning({ id: orders.id });
  if (!order) throw new Error("Bestellung konnte nicht angelegt werden");

  await db.insert(orderItems).values(
    input.items.map((item, index) => ({
      orderId: order.id,
      sku: item.sku ?? `SKU-${sequence}-${index + 1}`,
      name: item.name ?? `Articolo ${index + 1}`,
      variantTitle: "",
      quantity: item.qty,
      unitNetCents: Math.round(item.net / item.qty),
      unitGrossCents: Math.round((item.net + item.vat) / item.qty),
      vatRateBp: item.rate,
      netCents: item.net,
      vatCents: item.vat,
      grossCents: item.net + item.vat,
    })),
  );
  return { orderId: order.id, number, totalCents };
}

export async function seedRefund(orderId: string, amountCents: number, status: "pending" | "succeeded" | "failed" = "succeeded"): Promise<string> {
  const db = await getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new Error("Bestellung fehlt");
  const [payment] = await db
    .insert(payments)
    .values({ orderId, amountCents: order.totalCents, status: "succeeded", stripePaymentIntentId: `pi_${orderId}_${amountCents}_${Math.random()}` })
    .returning({ id: payments.id });
  const [refund] = await db
    .insert(refunds)
    .values({ orderId, paymentId: payment?.id ?? null, amountCents, status, reason: null })
    .returning({ id: refunds.id });
  if (!refund) throw new Error("Erstattung konnte nicht angelegt werden");
  return refund.id;
}

export async function loadInvoice(invoiceId: string): Promise<typeof invoices.$inferSelect> {
  const db = await getDb();
  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
  if (!invoice) throw new Error("Dokument fehlt");
  return invoice;
}

export async function ledgerForOrder(orderId: string): Promise<(typeof ledgerEntries.$inferSelect)[]> {
  const db = await getDb();
  return db.select().from(ledgerEntries).where(eq(ledgerEntries.orderId, orderId));
}
