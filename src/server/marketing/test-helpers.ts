import { randomUUID } from "node:crypto";
import type { Db } from "@/db";
import { cartItems, carts, categories, categoryTranslations, orderItems, orders, productImages, products, productTranslations, shippingRates, users, variants } from "@/db/schema";

/** Testdaten fuer die Marketing-Tests (nur in *.test.ts verwendet). */

export async function seedCategory(db: Db, name = "Cucina"): Promise<string> {
  const [row] = await db.insert(categories).values({ slug: `cat-${randomUUID().slice(0, 8)}` }).returning({ id: categories.id });
  await db.insert(categoryTranslations).values({ categoryId: row!.id, locale: "it", name });
  return row!.id;
}

export type SeedProductOptions = {
  status?: "draft" | "active" | "archived";
  compliance?: "ok" | "missing" | "blocked";
  brand?: string | null;
  categoryId?: string | null;
  name?: string | null;
  description?: string;
  image?: string | null;
  variants?: { sku?: string; title?: string; priceCents?: number; compareAtCents?: number | null; stock?: number; allowBackorder?: boolean; ean?: string | null; active?: boolean; weightGrams?: number; costCents?: number }[];
};

export async function seedProduct(db: Db, opts: SeedProductOptions = {}): Promise<{ productId: string; variantIds: string[]; slug: string }> {
  const slug = `prod-${randomUUID().slice(0, 8)}`;
  const [product] = await db
    .insert(products)
    .values({
      slug,
      status: opts.status ?? "active",
      complianceStatus: opts.compliance ?? "ok",
      brand: opts.brand === undefined ? "Acme" : opts.brand,
      categoryId: opts.categoryId ?? null,
    })
    .returning({ id: products.id });
  const productId = product!.id;
  if (opts.name !== null) {
    await db.insert(productTranslations).values({
      productId,
      locale: "it",
      name: opts.name ?? "Lampada da tavolo",
      description: opts.description ?? "<p>Lampada LED dimmerabile con braccio regolabile. Luce calda.</p>",
    });
  }
  if (opts.image !== null) await db.insert(productImages).values({ productId, url: opts.image ?? "https://cdn.example.com/lampada.jpg", position: 0 });
  const variantIds: string[] = [];
  for (const [i, v] of (opts.variants ?? [{}]).entries()) {
    const [row] = await db
      .insert(variants)
      .values({
        productId,
        sku: v.sku ?? `SKU-${randomUUID().slice(0, 8)}`,
        title: v.title ?? "",
        priceCents: v.priceCents ?? 2990,
        compareAtCents: v.compareAtCents ?? null,
        stock: v.stock ?? 10,
        allowBackorder: v.allowBackorder ?? false,
        ean: v.ean === undefined ? "4006381333931" : v.ean,
        active: v.active ?? true,
        weightGrams: v.weightGrams ?? 500,
        costCents: v.costCents ?? 1000,
        position: i,
      })
      .returning({ id: variants.id });
    variantIds.push(row!.id);
  }
  return { productId, variantIds, slug };
}

export async function seedShippingRate(db: Db, values: Partial<typeof shippingRates.$inferInsert> = {}): Promise<void> {
  await db.insert(shippingRates).values({ name: "Standard", countries: ["IT"], priceCents: 490, ...values });
}

export async function seedUser(db: Db, email: string): Promise<string> {
  const [row] = await db.insert(users).values({ email }).returning({ id: users.id });
  return row!.id;
}

export async function seedCart(db: Db, opts: { userId?: string | null; variantId: string; quantity?: number; at: Date }): Promise<string> {
  const [cart] = await db
    .insert(carts)
    .values({ tokenHash: randomUUID(), userId: opts.userId ?? null, createdAt: opts.at, updatedAt: opts.at })
    .returning({ id: carts.id });
  await db.insert(cartItems).values({ cartId: cart!.id, variantId: opts.variantId, quantity: opts.quantity ?? 1, createdAt: opts.at });
  return cart!.id;
}

const address = { name: "Test", line1: "Via Roma 1", postalCode: "20100", city: "Milano", country: "IT" };

export async function seedOrder(
  db: Db,
  opts: {
    email: string;
    status?: (typeof orders.$inferInsert)["status"];
    cartId?: string | null;
    discountCode?: string | null;
    paidAt?: Date | null;
    totalCents?: number;
    itemsNetCents?: number;
    discountNetCents?: number;
    refundedCents?: number;
    items?: { productId: string | null; name: string; quantity: number; netCents: number; unitCostCents: number }[];
  },
): Promise<string> {
  const [order] = await db
    .insert(orders)
    .values({
      number: `O-TEST-${randomUUID().slice(0, 8)}`,
      email: opts.email,
      status: opts.status ?? "paid",
      cartId: opts.cartId ?? null,
      discountCode: opts.discountCode ?? null,
      paidAt: opts.paidAt === undefined ? new Date() : opts.paidAt,
      billingAddress: address,
      shippingAddress: address,
      itemsNetCents: opts.itemsNetCents ?? 1000,
      discountNetCents: opts.discountNetCents ?? 0,
      refundedCents: opts.refundedCents ?? 0,
      totalCents: opts.totalCents ?? 1220,
      taxCountry: "IT",
      taxRegime: "ordinario",
      taxTreatment: "domestic",
      accessTokenHash: randomUUID(),
      termsAcceptedAt: new Date(),
    })
    .returning({ id: orders.id });
  for (const [i, item] of (opts.items ?? []).entries()) {
    await db.insert(orderItems).values({
      orderId: order!.id,
      productId: item.productId,
      sku: `S-${i}`,
      name: item.name,
      quantity: item.quantity,
      unitNetCents: Math.round(item.netCents / item.quantity),
      unitGrossCents: Math.round(item.netCents / item.quantity),
      vatRateBp: 2200,
      netCents: item.netCents,
      vatCents: 0,
      grossCents: item.netCents,
      unitCostCents: item.unitCostCents,
      position: i,
    });
  }
  return order!.id;
}
