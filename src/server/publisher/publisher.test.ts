import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { auditLog, controlEvents, pricingRules, products, settings as settingsTable, users } from "@/db/schema";
import { setImageRights } from "@/server/compliance";
import { createPricingRule, setExpectedDiscountBp, setSupplierTerms } from "@/server/pricing";
import { EU_GPSR, seedCategory, seedProduct, seedSupplier } from "@/server/pricing/test-helpers";
import { updateSettings } from "@/server/settings";
import { approve, autoPublishEligible, blockingFailures, mainFeature, reject, requestPublish, runPublishChecks, suggestSeoTitle } from "./index";

let db: Db;
let actorId: string;

beforeAll(async () => {
  db = await createTestDb();
  const [user] = await db.insert(users).values({ email: "owner@nexora.test", role: "owner" }).returning({ id: users.id });
  actorId = user!.id;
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
  await setExpectedDiscountBp(0);
});

const rule = {
  name: null,
  scope: "global" as const,
  categoryId: null,
  minProfitCents: 200,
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

const fullTranslations = ["it", "de", "en"].map((locale) => ({
  locale,
  name: `Prodotto ${locale}`,
  description: `Descrizione ${locale}`,
  safetyWarnings: locale === "it" ? "Avvertenze" : null,
  seoTitle: locale === "it" ? "Titolo SEO" : null,
}));

async function readyProduct(overrides: { priceCents?: number; costCents?: number } = {}) {
  const supplierId = await seedSupplier(db);
  await setSupplierTerms({ supplierId, currency: "EUR", shippingCents: 300, feeCents: 0 });
  await createPricingRule(rule);
  const categoryId = await seedCategory(db, `cat-${Math.random().toString(36).slice(2, 8)}`);
  const seeded = await seedProduct(db, {
    supplierId,
    categoryId,
    gpsr: EU_GPSR,
    images: ["https://cdn.example/p.jpg"],
    translations: fullTranslations,
    variants: [{ priceCents: overrides.priceCents ?? 2990, costCents: overrides.costCents ?? 1000 }],
  });
  await setImageRights(seeded.productId, "supplier_licensed");
  return seeded;
}

describe("Pruefungen", () => {
  it("vollstaendiges, rentables Produkt besteht alle blocking-Pruefungen", async () => {
    const { productId } = await readyProduct();
    const checks = await runPublishChecks(productId);
    expect(blockingFailures(checks)).toEqual([]);
    expect(checks.find((c) => c.code === "translations_optional")).toMatchObject({ ok: false, severity: "warning", message: "fr, es" });
  });

  it("meldet fehlende Uebersetzungen, Bildrechte, Kategorie und Rentabilitaet", async () => {
    const { productId } = await seedProduct(db, { images: ["https://cdn.example/p.jpg"], variants: [{ priceCents: 1000, costCents: 1500 }] });
    const failures = blockingFailures(await runPublishChecks(productId));
    expect(failures).toEqual(expect.arrayContaining(["compliance", "category", "supplier", "translations", "image_rights", "profitability"]));
    const translations = (await runPublishChecks(productId)).find((c) => c.code === "translations");
    expect(translations?.message).toBe("de, en");
  });
});

describe("Veroeffentlichen und Freigabe", () => {
  it("Freigabemodus (Standard): requestPublish -> pending, approve -> veroeffentlicht", async () => {
    const { productId } = await readyProduct();
    const requested = await requestPublish(productId, actorId);
    expect(requested).toMatchObject({ state: "pending", published: false });
    expect((await db.select().from(products).where(eq(products.id, productId)))[0]).toMatchObject({ status: "draft", approvalState: "pending" });

    const approved = await approve(productId, actorId, "ok");
    expect(approved.published).toBe(true);
    const row = (await db.select().from(products).where(eq(products.id, productId)))[0]!;
    expect(row).toMatchObject({ status: "active", approvalState: "approved", approvedBy: actorId });
    const kinds = (await db.select().from(controlEvents).where(eq(controlEvents.entityId, productId))).map((e) => e.kind).sort();
    expect(kinds).toEqual(["product.approval_requested", "product.approved", "product.published"]);
    await expect(approve(productId, actorId)).rejects.toMatchObject({ code: "approval_not_pending" });
  });

  it("ohne Freigabepflicht wird direkt veroeffentlicht; nicht bestandene Pruefungen verhindern es", async () => {
    await updateSettings({ control: { requireApproval: { newProducts: false } } });
    const { productId } = await readyProduct();
    expect(await requestPublish(productId, actorId)).toMatchObject({ published: true });
    expect((await db.select().from(products).where(eq(products.id, productId)))[0]!.status).toBe("active");

    const { productId: bad } = await readyProduct({ priceCents: 1000, costCents: 1500 });
    const result = await requestPublish(bad, actorId);
    expect(result.published).toBe(false);
    expect(blockingFailures(result.checks)).toContain("profitability");
    expect((await db.select().from(products).where(eq(products.id, bad)))[0]!.status).toBe("draft");
    expect((await db.select().from(controlEvents).where(eq(controlEvents.entityId, bad))).map((e) => e.kind)).toContain("product.publish_blocked");
  });

  it("Ablehnung mit Begruendung", async () => {
    const { productId } = await readyProduct();
    await requestPublish(productId, actorId);
    await expect(reject(productId, actorId, "")).rejects.toBeTruthy();
    await reject(productId, actorId, "Bilder unscharf");
    expect((await db.select().from(products).where(eq(products.id, productId)))[0]!.approvalState).toBe("rejected");
    await expect(reject(productId, actorId, "nochmal")).rejects.toMatchObject({ code: "approval_not_pending" });
  });

  it("Autopilot veroeffentlicht nur freigegebene Produkte, die alle Pruefungen bestehen", async () => {
    const { productId } = await readyProduct();
    const { productId: notApproved } = await readyProduct();
    await db.update(products).set({ approvalState: "approved" }).where(eq(products.id, productId));

    expect(await autoPublishEligible()).toEqual({ published: [], skipped: [] }); // Modus manual

    await updateSettings({ control: { mode: "autopilot" } });
    const result = await autoPublishEligible();
    expect(result.published).toEqual([productId]);
    expect((await db.select().from(products).where(eq(products.id, notApproved)))[0]!.status).toBe("draft");
    const audit = await db.select().from(auditLog).where(eq(auditLog.entityId, productId));
    expect(audit.map((a) => a.action)).toEqual(["product.auto_published"]);
  });
});

describe("SEO-Vorschlag", () => {
  it("Marke + Name + Hauptmerkmal, ohne Doppelung, hoechstens 60 Zeichen", () => {
    expect(suggestSeoTitle({ brand: "Lumo", name: "Lampada da tavolo LED", feature: "Nero" })).toBe("Lumo Lampada da tavolo LED – Nero");
    expect(suggestSeoTitle({ brand: "Lumo", name: "Lumo Lampada", feature: null })).toBe("Lumo Lampada");
    const long = suggestSeoTitle({ brand: "Marca", name: "Set di coltelli professionali in acciaio inossidabile con ceppo in legno", feature: "6 pezzi" });
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith(" ")).toBe(false);
    expect(mainFeature([{ options: { Colore: "Nero" } }, { options: { Colore: "Bianco" } }])).toBe("Nero, Bianco");
    expect(mainFeature([{ options: {} }])).toBeNull();
  });
});
