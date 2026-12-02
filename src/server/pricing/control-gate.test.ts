import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { auditLog, controlEvents, jobs, pricingRules, products, settings as settingsTable, variants } from "@/db/schema";
import { updateSettings } from "@/server/settings";
import { applyRules, createPricingRule, repriceAll, setExpectedDiscountBp, setSupplierTerms } from "./index";
import { seedProduct, seedSupplier } from "./test-helpers";

let db: Db;

const rule = {
  name: "Standard",
  scope: "global" as const,
  categoryId: null,
  minProfitCents: 300,
  minMarginBp: 1000,
  maxPriceCents: null,
  targetMarginBp: 3000,
  rounding: "x90" as const,
  paymentFeeBp: 150,
  paymentFeeFixedCents: 25,
  returnRateBp: 200,
  adCostBp: 0,
  otherCostBp: 0,
  autoAdjust: false,
  autoDeactivate: false,
  priority: 0,
  active: true,
  notes: null,
};

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await closeDb();
});
beforeEach(async () => {
  await db.delete(controlEvents);
  await db.delete(auditLog);
  await db.delete(pricingRules);
  await db.delete(products);
  await db.delete(settingsTable);
  await db.delete(jobs);
  await setExpectedDiscountBp(0);
});

/** Aktives Produkt mit negativem Deckungsbeitrag (Preis 10,00 EUR, Einkauf 15,00 EUR). */
async function negativeMarginProduct() {
  const supplierId = await seedSupplier(db);
  await setSupplierTerms({ supplierId, currency: "EUR", shippingCents: 300, feeCents: 0 });
  await createPricingRule(rule);
  return seedProduct(db, { supplierId, status: "active", variants: [{ priceCents: 1000, costCents: 1500 }] });
}

async function variantActive(id: string): Promise<boolean> {
  return (await db.select({ active: variants.active }).from(variants).where(eq(variants.id, id)))[0]!.active;
}

describe("Profit Engine fragt das Control Center (automatische Laeufe)", () => {
  it("Modus manual: repriceAll deaktiviert nicht, die Sperre steht im Ereignisprotokoll", async () => {
    const { productId, variantIds } = await negativeMarginProduct();
    const result = await repriceAll();
    expect(result.deactivated).toBe(0);
    expect(await variantActive(variantIds[0]!)).toBe(true);
    const events = await db.select().from(controlEvents).where(eq(controlEvents.entityId, productId));
    expect(events.map((e) => e.kind)).toEqual(["product.blocked"]);
    expect(events[0]!.data).toMatchObject({ kind: "product.deactivate", reasons: ["mode_manual"], automatic: true });
  });

  it("Modus semi: Schutzmassnahme erlaubt, Ereignis ueber recordEvent", async () => {
    await updateSettings({ control: { mode: "semi" } });
    const { productId, variantIds } = await negativeMarginProduct();
    const result = await repriceAll();
    expect(result.deactivated).toBe(1);
    expect(await variantActive(variantIds[0]!)).toBe(false);
    const kinds = (await db.select().from(controlEvents).where(eq(controlEvents.entityId, productId))).map((e) => e.kind).sort();
    expect(kinds).toEqual(["product.withdrawn", "variant.deactivated"]);
  });

  it("manuelle Anwendung (applyRules aus der Verwaltung) gilt in jedem Modus", async () => {
    const { productId, variantIds } = await negativeMarginProduct();
    const result = await applyRules(productId, { actorId: null });
    expect(result.deactivated).toBe(1);
    expect(await variantActive(variantIds[0]!)).toBe(false);
  });
});
