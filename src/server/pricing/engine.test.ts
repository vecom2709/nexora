import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { auditLog, controlEvents, jobs, priceHistory, pricingRules, products, settings as settingsTable, variants } from "@/db/schema";
import { DomainError } from "@/server/contracts";
import { updateSettings } from "@/server/settings";
import { listRecurringTasks } from "@/server/jobs/registry";
import {
  applyRules,
  computeCost,
  createPricingRule,
  evaluateVariant,
  getPricingInputs,
  parseRateToMicros,
  formatRateMicros,
  recommendPrice,
  repriceAll,
  setExchangeRate,
  setExpectedDiscountBp,
  setSupplierTerms,
  updatePricingRule,
} from "./index";
import { seedCategory, seedProduct, seedSupplier } from "./test-helpers";

let db: Db;

const fullRule = {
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

describe("Vollkostenrechnung aus der Datenbank", () => {
  it("weist ohne Regel und ohne Lieferantenkonditionen die fehlenden Anteile als unbekannt aus", async () => {
    const { variantIds } = await seedProduct(db, { variants: [{ priceCents: 2990, costCents: 1000 }] });
    const cost = await computeCost(variantIds[0]!);
    expect(cost.totalCostCents).toBeNull();
    expect(cost.profitCents).toBeNull();
    expect(cost.unknown).toEqual(expect.arrayContaining(["supplierShippingCents", "supplierFeeCents", "paymentFeeCents", "returnCostCents", "adCostCents", "otherCostCents"]));
    expect(cost.ruleId).toBeNull();
    // forfettario (Standard): Erloes = Preis
    expect(cost.netRevenueCents).toBe(2990);
  });

  it("rechnet mit Regel, Lieferantenkonditionen und Fremdwaehrung (manueller Kurs) vollstaendig", async () => {
    const supplierId = await seedSupplier(db);
    await setSupplierTerms({ supplierId, currency: "USD", shippingCents: 500, feeCents: 100 });
    await createPricingRule(fullRule);
    const { variantIds } = await seedProduct(db, { supplierId, variants: [{ priceCents: 4990, costCents: 2000 }] });

    const withoutRate = await computeCost(variantIds[0]!);
    expect(withoutRate.unknown).toContain("exchangeRate");
    expect(withoutRate.unknown).toContain("purchaseCents");
    expect(withoutRate.totalCostCents).toBeNull();
    expect(withoutRate.currency.code).toBe("USD");

    await setExchangeRate({ currency: "usd", rateMicros: parseRateToMicros("0,92"), note: "EZB-Referenzkurs" });
    const cost = await computeCost(variantIds[0]!);
    expect(cost.purchaseCents).toBe(1840);
    expect(cost.supplierShippingCents).toBe(460);
    expect(cost.supplierFeeCents).toBe(92);
    expect(cost.paymentFeeCents).toBe(75 + 25);
    expect(cost.returnCostCents).toBe(100);
    expect(cost.totalCostCents).toBe(1840 + 460 + 92 + 100 + 100 + 0 + 0 + 0);
    expect(cost.profitCents).toBe(4990 - 2592);
    expect(cost.unknown).toEqual([]);
    expect(cost.currency).toMatchObject({ code: "USD", rateMicros: 920_000, rateNote: "EZB-Referenzkurs" });

    // Simulation zu einem anderen Preis
    const at = await computeCost(variantIds[0]!, { priceCents: 3990 });
    expect(at.priceCents).toBe(3990);
    await expect(computeCost(variantIds[0]!, { priceCents: -1 })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("ordinario: IT-IVA wird aus dem Bruttopreis herausgerechnet", async () => {
    const tax = await import("@/server/tax");
    await tax.seedVatRates();
    await updateSettings({ tax: { regime: "ordinario" } });
    const supplierId = await seedSupplier(db);
    await setSupplierTerms({ supplierId, currency: "EUR", shippingCents: 0, feeCents: 0 });
    await createPricingRule(fullRule);
    const { variantIds } = await seedProduct(db, { supplierId, variants: [{ priceCents: 12200, costCents: 5000 }] });
    const cost = await computeCost(variantIds[0]!);
    expect(cost.netRevenueCents).toBe(10000);
    expect(cost.vatCents).toBe(2200);
  });

  it("Kategorie-Regel geht der globalen Regel vor, auch fuer Unterkategorien", async () => {
    const parent = await seedCategory(db, "cucina");
    const child = await seedCategory(db, "coltelli", { parentId: parent });
    const global = await createPricingRule({ ...fullRule, priority: 100 });
    const catRule = await createPricingRule({ ...fullRule, name: "Kueche", scope: "category", categoryId: parent, priority: 0 });
    const { variantIds } = await seedProduct(db, { categoryId: child });
    expect((await computeCost(variantIds[0]!)).ruleId).toBe(catRule.id);
    const { variantIds: other } = await seedProduct(db, {});
    expect((await computeCost(other[0]!)).ruleId).toBe(global.id);
  });

  it("lehnt widerspruechliche Regeln ab", async () => {
    await expect(createPricingRule({ ...fullRule, scope: "category", categoryId: null })).rejects.toMatchObject({ code: "pricing_rule_invalid" });
    await expect(createPricingRule({ ...fullRule, minMarginBp: 4000, targetMarginBp: 3000 })).rejects.toMatchObject({ code: "pricing_rule_invalid" });
    await expect(createPricingRule({ ...fullRule, adCostBp: 8000 })).rejects.toMatchObject({ code: "pricing_rule_invalid" });
  });

  it("unbekannte Variante -> variant_not_found", async () => {
    await expect(computeCost("00000000-0000-4000-8000-000000000000")).rejects.toBeInstanceOf(DomainError);
    await expect(computeCost("kaputt")).rejects.toMatchObject({ code: "variant_not_found" });
  });
});

describe("Empfehlung, Bewertung und Regelanwendung", () => {
  async function setup(opts: { priceCents: number; costCents: number; rule?: Partial<typeof fullRule>; status?: "draft" | "active" }) {
    const supplierId = await seedSupplier(db);
    await setSupplierTerms({ supplierId, currency: "EUR", shippingCents: 300, feeCents: 0 });
    const rule = await createPricingRule({ ...fullRule, ...opts.rule });
    const seeded = await seedProduct(db, { supplierId, status: opts.status ?? "active", variants: [{ priceCents: opts.priceCents, costCents: opts.costCents }] });
    return { ...seeded, rule, supplierId };
  }

  it("empfiehlt einen Preis mit Zielmarge und Rundung", async () => {
    const { variantIds, rule } = await setup({ priceCents: 1990, costCents: 1000 });
    const rec = await recommendPrice(variantIds[0]!);
    expect(rec.ruleId).toBe(rule.id);
    expect(rec.recommendedPriceCents! % 100).toBe(90);
    const atRec = await computeCost(variantIds[0]!, { priceCents: rec.recommendedPriceCents! });
    expect(atRec.marginBp!).toBeGreaterThanOrEqual(3000);
    expect(rec.reasons).toContain("target_margin");
  });

  it("negativer Deckungsbeitrag: Variante wird deaktiviert, Produkt zurueckgezogen, mit control_event und Audit", async () => {
    const { productId, variantIds } = await setup({ priceCents: 1000, costCents: 1500 });
    const evaluation = await evaluateVariant(variantIds[0]!);
    expect(evaluation.status).toBe("negative_margin");
    expect(evaluation.action).toBe("deactivate");

    const dry = await applyRules(productId, { dryRun: true });
    expect(dry.deactivated).toBe(1);
    expect((await db.select().from(variants).where(eq(variants.id, variantIds[0]!)))[0]!.active).toBe(true);

    const result = await applyRules(productId, { actorId: null });
    expect(result).toMatchObject({ deactivated: 1, adjusted: 0, withdrawn: true });
    expect((await db.select().from(variants).where(eq(variants.id, variantIds[0]!)))[0]!.active).toBe(false);
    expect((await db.select().from(products).where(eq(products.id, productId)))[0]!.status).toBe("draft");
    const events = await db.select().from(controlEvents).where(eq(controlEvents.entityId, productId));
    expect(events.map((e) => e.kind).sort()).toEqual(["product.withdrawn", "variant.deactivated"]);
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, productId));
    expect(audits.map((a) => a.action).sort()).toEqual(["pricing.product_withdrawn", "pricing.variant_deactivated"]);
  });

  it("blockNegativeMargin=false: keine automatische Deaktivierung", async () => {
    await updateSettings({ pricing: { blockNegativeMargin: false } });
    const { variantIds } = await setup({ priceCents: 1000, costCents: 1500 });
    expect((await evaluateVariant(variantIds[0]!)).action).toBe("none");
  });

  it("autoAdjust: manuell in jedem Modus, automatisch (repriceAll) nur im Autopilot; Streichpreis darunter wird entfernt", async () => {
    const { productId, variantIds } = await setup({ priceCents: 1990, costCents: 1000, rule: { autoAdjust: true } });
    await db.update(variants).set({ compareAtCents: 2000 }).where(eq(variants.id, variantIds[0]!));

    // Modus manual (Standard): Job aendert nichts
    const manualRun = await repriceAll();
    expect(manualRun).toMatchObject({ checked: 1, adjusted: 0 });
    expect((await db.select().from(variants).where(eq(variants.id, variantIds[0]!)))[0]!.priceCents).toBe(1990);

    // Modus semi: Vorschlag als control_event, kein Preiswechsel
    await updateSettings({ control: { mode: "semi" } });
    await repriceAll();
    expect((await db.select().from(variants).where(eq(variants.id, variantIds[0]!)))[0]!.priceCents).toBe(1990);
    expect((await db.select().from(controlEvents)).map((e) => e.kind)).toContain("price.adjust_proposed");

    // Autopilot: Preis angepasst, Audit-Eintrag ohne Akteur
    await updateSettings({ control: { mode: "autopilot" } });
    const auto = await repriceAll();
    expect(auto.adjusted).toBe(1);
    const after = (await db.select().from(variants).where(eq(variants.id, variantIds[0]!)))[0]!;
    expect(after.priceCents).toBeGreaterThan(1990);
    expect(after.priceCents % 100).toBe(90);
    expect(after.compareAtCents).toBeNull();
    const audit = await db.select().from(auditLog).where(eq(auditLog.entityId, productId));
    expect(audit[0]).toMatchObject({ action: "pricing.price_adjusted", actorId: null });
    expect(audit[0]!.data).toMatchObject({ from: 1990, to: after.priceCents });

    // Omnibus: genau ein Historieneintrag (source pricing) mit dem neuen Preis, im selben Lauf geschrieben.
    const history = await db.select().from(priceHistory).where(eq(priceHistory.variantId, variantIds[0]!));
    expect(history.map((h) => ({ priceCents: h.priceCents, source: h.source }))).toEqual([{ priceCents: after.priceCents, source: "pricing" }]);

    // Zweiter Lauf: nichts mehr zu tun (idempotent), keine weitere Historie
    expect((await repriceAll()).adjusted).toBe(0);
    expect(await db.select().from(priceHistory).where(eq(priceHistory.variantId, variantIds[0]!))).toHaveLength(1);
  });

  it("autoDeactivate bei verfehltem Mindestgewinn", async () => {
    const { productId } = await setup({ priceCents: 1500, costCents: 1000, rule: { autoDeactivate: true, minProfitCents: 500 } });
    const evaluations = (await applyRules(productId, { dryRun: true })).evaluations;
    expect(evaluations[0]!.status).toBe("below_min_profit");
    expect(evaluations[0]!.action).toBe("deactivate");
  });

  it("Regeln aendern: updatePricingRule liefert vorher/nachher", async () => {
    const rule = await createPricingRule(fullRule);
    const { before, after } = await updatePricingRule(rule.id, { ...fullRule, targetMarginBp: 3500 });
    expect(before.targetMarginBp).toBe(3000);
    expect(after.targetMarginBp).toBe(3500);
    await expect(updatePricingRule("00000000-0000-4000-8000-000000000000", fullRule)).rejects.toMatchObject({ code: "pricing_rule_not_found" });
  });
});

describe("Eingaben und Job", () => {
  it("Kurse: Parsing, Formatierung, EUR braucht keinen Kurs", async () => {
    expect(parseRateToMicros("1,085")).toBe(1_085_000);
    expect(parseRateToMicros("0.9234")).toBe(923_400);
    expect(formatRateMicros(1_085_000)).toBe("1,085");
    expect(() => parseRateToMicros("abc")).toThrow();
    await expect(setExchangeRate({ currency: "EUR", rateMicros: 1_000_000, note: "x y z" })).rejects.toBeTruthy();
    const inputs = await getPricingInputs();
    expect(inputs.exchangeRates).toEqual({});
  });

  it("registriert den Job-Handler und reiht den naechtlichen Lauf idempotent ein", async () => {
    const { getJobHandler } = await import("@/server/jobs/registry");
    expect(getJobHandler("pricing.reprice")).not.toBeNull();
    const task = listRecurringTasks().find((t) => t.name === "pricing.nightly");
    expect(task).toBeDefined();
    const now = new Date("2026-12-02T03:00:00Z");
    await task!.task(now);
    await task!.task(now);
    const queued = await db.select().from(jobs).where(eq(jobs.type, "pricing.reprice"));
    expect(queued).toHaveLength(1);
  });
});
