/**
 * Testdaten fuer Control Center, Cashflow, Bank und Lieferantenbestellungen (nur Tests).
 * Legt echte Zeilen in der Test-Datenbank (PGlite) an.
 */
import { getDb } from "@/db";
import {
  controlEvents,
  orderItems,
  orders,
  payments,
  products,
  purchaseOrderItems,
  purchaseOrders,
  stripeBalanceSnapshots,
  suppliers,
  variants,
  type AddressSnapshot,
} from "@/db/schema";
import { updateSettings } from "@/server/settings";

export const TEST_ADDRESS: AddressSnapshot = {
  name: "Giulia Bianchi",
  line1: "Via Garibaldi 3",
  postalCode: "10121",
  city: "Torino",
  province: "TO",
  country: "IT",
};

let seq = 0;
export const nextSeq = () => String(++seq).padStart(5, "0");

type SupplierRow = typeof suppliers.$inferSelect;
type VariantRow = typeof variants.$inferSelect;

export async function seedSupplier(opts: { type?: SupplierRow["type"]; orderEmail?: string | null; lastSyncAt?: Date | null; active?: boolean } = {}): Promise<SupplierRow> {
  const db = await getDb();
  const n = nextSeq();
  const [row] = await db
    .insert(suppliers)
    .values({
      code: `SUP${n}`,
      name: `Lieferant ${n}`,
      type: opts.type ?? "csv_feed",
      orderEmail: opts.orderEmail === undefined ? `orders${n}@supplier.example` : opts.orderEmail,
      feedUrl: opts.type === "manual" ? null : `https://feeds.supplier.example/${n}.csv`,
      lastSyncAt: opts.lastSyncAt === undefined ? new Date() : opts.lastSyncAt,
      active: opts.active ?? true,
      country: "IT",
    })
    .returning();
  if (!row) throw new Error("Lieferant nicht angelegt");
  return row;
}

export async function seedVariant(supplierId: string | null, v: { stock?: number; costCents?: number; priceCents?: number } = {}): Promise<VariantRow> {
  const db = await getDb();
  const n = nextSeq();
  const [product] = await db.insert(products).values({ slug: `ctrl-p-${n}`, status: "active", supplierId }).returning();
  if (!product) throw new Error("Produkt nicht angelegt");
  const [variant] = await db
    .insert(variants)
    .values({
      productId: product.id,
      sku: `CTRL-${n}`,
      supplierSku: `SUP-SKU-${n}`,
      stock: v.stock ?? 10,
      costCents: v.costCents ?? 1000,
      priceCents: v.priceCents ?? 3660,
    })
    .returning();
  if (!variant) throw new Error("Variante nicht angelegt");
  return variant;
}

export type SeededPurchaseOrder = {
  orderId: string;
  purchaseOrderId: string;
  orderNumber: string;
  number: string;
};

/**
 * Bezahlte Bestellung mit einer Position und zugehoeriger offener Lieferantenbestellung.
 * Standard: 1 Stueck, netto 30,00 EUR, Einkauf 10,00 EUR, Zahlung mit 0,80 EUR Gebuehr.
 */
export async function seedPurchaseOrder(opts: {
  supplier: SupplierRow;
  variant: VariantRow;
  quantity?: number;
  unitNetCents?: number;
  unitCostCents?: number;
  shippingCostCents?: number;
  feeCents?: number | null;
  orderCreatedAt?: Date;
}): Promise<SeededPurchaseOrder> {
  const db = await getDb();
  const n = nextSeq();
  const quantity = opts.quantity ?? 1;
  const unitNet = opts.unitNetCents ?? 3000;
  const unitCost = opts.unitCostCents ?? opts.variant.costCents;
  const net = unitNet * quantity;
  const vat = Math.round(net * 0.22);
  const createdAt = opts.orderCreatedAt ?? new Date(Date.now() - 60 * 60_000);
  const [order] = await db
    .insert(orders)
    .values({
      number: `O-CTRL-${n}`,
      email: `kunde${n}@example.com`,
      status: "paid",
      billingAddress: TEST_ADDRESS,
      shippingAddress: TEST_ADDRESS,
      itemsNetCents: net,
      taxCents: vat,
      totalCents: net + vat,
      taxCountry: "IT",
      taxRegime: "ordinario",
      taxTreatment: "domestic",
      accessTokenHash: `ctrl-hash-${n}`,
      termsAcceptedAt: createdAt,
      createdAt,
      paidAt: createdAt,
    })
    .returning();
  if (!order) throw new Error("Bestellung nicht angelegt");
  const [item] = await db
    .insert(orderItems)
    .values({
      orderId: order.id,
      productId: opts.variant.productId,
      variantId: opts.variant.id,
      supplierId: opts.supplier.id,
      sku: opts.variant.sku,
      supplierSku: opts.variant.supplierSku,
      name: `Artikel ${n}`,
      quantity,
      unitNetCents: unitNet,
      unitGrossCents: Math.round(unitNet * 1.22),
      vatRateBp: 2200,
      netCents: net,
      vatCents: vat,
      grossCents: net + vat,
      unitCostCents: unitCost,
    })
    .returning();
  if (!item) throw new Error("Position nicht angelegt");
  if (opts.feeCents !== null) {
    await db.insert(payments).values({
      orderId: order.id,
      stripePaymentIntentId: `pi_ctrl_${n}`,
      stripeChargeId: `ch_ctrl_${n}`,
      amountCents: net + vat,
      feeCents: opts.feeCents ?? 80,
      status: "succeeded",
      createdAt,
    });
  }
  const [po] = await db
    .insert(purchaseOrders)
    .values({
      number: `PO-CTRL-${n}`,
      supplierId: opts.supplier.id,
      orderId: order.id,
      costCents: unitCost * quantity,
      shippingCostCents: opts.shippingCostCents ?? 0,
    })
    .returning();
  if (!po) throw new Error("PO nicht angelegt");
  await db.insert(purchaseOrderItems).values({
    purchaseOrderId: po.id,
    orderItemId: item.id,
    supplierSku: opts.variant.supplierSku ?? opts.variant.sku,
    name: item.name,
    quantity,
    unitCostCents: unitCost,
  });
  return { orderId: order.id, purchaseOrderId: po.id, orderNumber: order.number, number: po.number };
}

export const TEST_STRIPE_KEY = "sk_test_controlcenter0000000000";

/** Stripe "verbunden" (Testschluessel), Guthaben-Momentaufnahme, Bank-Schlusssaldo und Ruecklagen gesetzt. */
export async function seedKnownLiquidity(opts: { availableCents: number; bankCents: number; pendingCents?: number }): Promise<void> {
  process.env.STRIPE_SECRET_KEY = TEST_STRIPE_KEY;
  const db = await getDb();
  await db.insert(stripeBalanceSnapshots).values({ availableCents: opts.availableCents, pendingCents: opts.pendingCents ?? 0, livemode: false });
  await db.insert(controlEvents).values({
    kind: "bank.statement_balance",
    message: "Testsaldo",
    data: { balanceCents: opts.bankCents, date: new Date().toISOString().slice(0, 10), iban: "IT60X0542811101000000123456" },
  });
  await updateSettings({ reserves: { taxReserveBp: 1, socialReserveBp: 1 } });
}

/** Autopilot mit grosszuegigen Limits. */
export async function enableAutopilot(limits: Partial<{ dailySpendCents: number; monthlySpendCents: number; maxPurchaseOrderCents: number; minLiquidityReserveCents: number }> = {}): Promise<void> {
  await updateSettings({
    control: {
      mode: "autopilot",
      limits: {
        dailySpendCents: limits.dailySpendCents ?? 1_000_000,
        monthlySpendCents: limits.monthlySpendCents ?? 10_000_000,
        maxPurchaseOrderCents: limits.maxPurchaseOrderCents ?? 500_000,
        minLiquidityReserveCents: limits.minLiquidityReserveCents ?? 0,
      },
    },
  });
}
