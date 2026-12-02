/**
 * Nur fuer Tests (checkout, orders): Ersatz fuer die Nachbarmodule und Testdaten.
 * Die Ersatzmodule arbeiten gegen die echte Testdatenbank, damit Bestand und Jobs pruefbar bleiben.
 */
import { isValidCodiceFiscale, isValidPartitaIva } from "@/server/tax/identifiers";
import { createHash, randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { getDb, type DbOrTx } from "@/db";
import { jobs, productTranslations, products, shippingRates, suppliers, variants, type TaxBreakdownLine } from "@/db/schema";
import { netFromGross } from "@/lib/money";
import { DomainError, type CheckoutInput, type TaxCalculationInput, type TaxCalculationResult, type VatClass } from "@/server/contracts";

export function authMock() {
  return {
    hashToken: (token: string) => createHash("sha256").update(token).digest("hex"),
    randomToken: (bytes = 32) => randomBytes(bytes).toString("base64url"),
  };
}

type StockItem = { variantId: string; quantity: number };

export function catalogMock() {
  return {
    async reserveStock(tx: DbOrTx, items: StockItem[]): Promise<void> {
      for (const item of items) {
        const row = (await tx.select().from(variants).where(eq(variants.id, item.variantId)).limit(1))[0];
        if (!row || !row.active) throw new DomainError("variant_unavailable", "nicht verkaeuflich", { variantId: item.variantId });
        if (!row.allowBackorder && row.stock < item.quantity) throw new DomainError("out_of_stock", "kein Bestand", { variantId: item.variantId });
        await tx
          .update(variants)
          .set({ stock: sql`${variants.stock} - ${item.quantity}` })
          .where(eq(variants.id, item.variantId));
      }
    },
    async releaseStock(tx: DbOrTx, items: StockItem[]): Promise<void> {
      for (const item of items) {
        await tx
          .update(variants)
          .set({ stock: sql`${variants.stock} + ${item.quantity}` })
          .where(eq(variants.id, item.variantId));
      }
    },
  };
}

export function jobsMock() {
  return {
    async enqueueJob(
      type: string,
      payload: Record<string, unknown>,
      opts?: { runAt?: Date; dedupeKey?: string; maxAttempts?: number; tx?: DbOrTx },
    ): Promise<void> {
      const db = opts?.tx ?? (await getDb());
      await db
        .insert(jobs)
        .values({ type, payload, runAt: opts?.runAt ?? new Date(), dedupeKey: opts?.dedupeKey ?? null, maxAttempts: opts?.maxAttempts ?? 8 })
        .onConflictDoNothing();
    },
  };
}

const STANDARD_RATES: Record<string, number> = { IT: 2200, DE: 1900, FR: 2000 };

function rateOf(country: string, vatClass: VatClass): number {
  if (vatClass === "zero") return 0;
  if (vatClass === "reduced") return 1000;
  if (vatClass === "super_reduced") return 400;
  return STANDARD_RATES[country] ?? 2100;
}

/** Vereinfachte Steuer (regime ordinario, OSS, Bruttopreise); `viesResult` steuert die USt-IdNr.-Pruefung. */
export function taxMock() {
  const state = { viesResult: { valid: null as boolean | null }, calls: [] as TaxCalculationInput[] };
  return {
    __state: state,
    // Reine Pruefziffern-Funktionen: unveraendert aus dem Steuermodul.
    isValidCodiceFiscale,
    isValidPartitaIva,
    async validateVatNumber(): Promise<{ valid: boolean | null }> {
      return state.viesResult;
    },
    async calculateTax(input: TaxCalculationInput): Promise<TaxCalculationResult> {
      state.calls.push(input);
      const crossBorder = input.shipToCountry !== "IT";
      const reverse = crossBorder && input.customerType === "b2b" && input.vatNumberValidated === true;
      const taxCountry = crossBorder ? input.shipToCountry : "IT";
      const lines = input.lines.map((l) => {
        if (reverse) {
          const netCents = netFromGross(l.amountCents, rateOf("IT", l.vatClass));
          return { ref: l.ref, rateBp: 0, netCents, vatCents: 0, grossCents: netCents };
        }
        const rateBp = rateOf(taxCountry, l.vatClass);
        const netCents = netFromGross(l.amountCents, rateBp);
        return { ref: l.ref, rateBp, netCents, vatCents: l.amountCents - netCents, grossCents: l.amountCents };
      });
      const byRate = new Map<number, TaxBreakdownLine>();
      for (const l of lines) {
        const g = byRate.get(l.rateBp) ?? { rateBp: l.rateBp, netCents: 0, vatCents: 0, grossCents: 0 };
        g.netCents += l.netCents;
        g.vatCents += l.vatCents;
        g.grossCents += l.grossCents;
        byRate.set(l.rateBp, g);
      }
      const netCents = lines.reduce((s, l) => s + l.netCents, 0);
      const vatCents = lines.reduce((s, l) => s + l.vatCents, 0);
      return {
        regime: "ordinario",
        treatment: reverse ? "reverse_charge" : crossBorder ? "oss" : "domestic",
        taxCountry,
        lines,
        breakdown: [...byRate.values()],
        netCents,
        vatCents,
        grossCents: netCents + vatCents,
      };
    },
  };
}

/* ------------------------------------------------------------------ */
/* Testdaten                                                           */
/* ------------------------------------------------------------------ */

let counter = 0;

export async function createSupplier(): Promise<string> {
  const db = await getDb();
  counter += 1;
  const rows = await db.insert(suppliers).values({ code: `SUP-${counter}`, name: `Lieferant ${counter}` }).returning({ id: suppliers.id });
  return rows[0]!.id;
}

export async function createVariant(opts: {
  priceCents: number;
  stock?: number;
  vatClass?: VatClass;
  weightGrams?: number;
  costCents?: number;
  allowBackorder?: boolean;
  supplierId?: string | null;
  names?: Record<string, string>;
}): Promise<{ productId: string; variantId: string; sku: string }> {
  const db = await getDb();
  counter += 1;
  const product = (
    await db
      .insert(products)
      .values({ slug: `produkt-${counter}`, status: "active", complianceStatus: "ok", vatClass: opts.vatClass ?? "standard", supplierId: opts.supplierId ?? null })
      .returning({ id: products.id })
  )[0]!;
  const names = opts.names ?? { it: `Prodotto ${counter}`, de: `Produkt ${counter}` };
  await db.insert(productTranslations).values(Object.entries(names).map(([locale, name]) => ({ productId: product.id, locale, name })));
  const sku = `SKU-${counter}`;
  const variant = (
    await db
      .insert(variants)
      .values({
        productId: product.id,
        sku,
        title: "Standard",
        priceCents: opts.priceCents,
        costCents: opts.costCents ?? 0,
        stock: opts.stock ?? 10,
        allowBackorder: opts.allowBackorder ?? false,
        supplierSku: `L-${sku}`,
        weightGrams: opts.weightGrams ?? 500,
      })
      .returning({ id: variants.id })
  )[0]!;
  return { productId: product.id, variantId: variant.id, sku };
}

export async function createShippingRateRow(opts: {
  countries: string[];
  priceCents: number;
  name?: string;
  minWeightGrams?: number;
  maxWeightGrams?: number | null;
  freeAboveCents?: number | null;
}): Promise<string> {
  const db = await getDb();
  const rows = await db
    .insert(shippingRates)
    .values({
      name: opts.name ?? "Standard",
      countries: opts.countries,
      priceCents: opts.priceCents,
      minWeightGrams: opts.minWeightGrams ?? 0,
      maxWeightGrams: opts.maxWeightGrams ?? null,
      freeAboveCents: opts.freeAboveCents ?? null,
    })
    .returning({ id: shippingRates.id });
  return rows[0]!.id;
}

export async function stockOf(variantId: string): Promise<number> {
  const db = await getDb();
  return (await db.select({ stock: variants.stock }).from(variants).where(eq(variants.id, variantId)))[0]!.stock;
}

export async function jobsOfType(type: string): Promise<(typeof jobs.$inferSelect)[]> {
  const db = await getDb();
  return db.select().from(jobs).where(eq(jobs.type, type));
}

export function checkoutInput(cartToken: string, shippingRateId: string, overrides: Partial<CheckoutInput> = {}): CheckoutInput {
  const address = { name: "Mario Rossi", line1: "Via Roma 1", postalCode: "20121", city: "Milano", province: "MI", country: "IT" };
  return {
    cartToken,
    email: "Mario.Rossi@Example.com",
    locale: "it",
    customerType: "b2c",
    billingAddress: address,
    shippingAddress: address,
    shippingRateId,
    termsAccepted: true,
    ...overrides,
  };
}
