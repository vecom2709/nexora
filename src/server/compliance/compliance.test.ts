import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { controlEvents, jobs, productCandidates, products, settings as settingsTable } from "@/db/schema";
import { updateSettings } from "@/server/settings";
import { listRecurringTasks } from "@/server/jobs/registry";
import { EU_GPSR, seedCategory, seedProduct, seedSupplier } from "@/server/pricing/test-helpers";
import { checkProduct, detectCountry, evaluateCompliance, getComplianceView, recheckAll, setImageRights, updateProductGpsr, updateSafetyTexts, type ComplianceInput } from "./index";

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  await db.delete(controlEvents);
  await db.delete(products);
  await db.delete(settingsTable);
});

describe("Laendererkennung", () => {
  it("erkennt Laendernamen in fuenf Sprachen und ISO-Codes am Ende der Anschrift", () => {
    expect(detectCountry("Via Roma 1, 20121 Milano, Italia")).toEqual({ code: "IT", eu: true });
    expect(detectCountry("Hauptstr. 5\n10115 Berlin\nDeutschland")).toEqual({ code: "DE", eu: true });
    expect(detectCountry("No. 8 Road, Shenzhen, China")).toEqual({ code: "CN", eu: false });
    expect(detectCountry("Room 5, Shenzhen, CN")).toEqual({ code: "CN", eu: false });
    expect(detectCountry("1 Main St, Springfield, USA")).toEqual({ code: "US", eu: false });
    expect(detectCountry("12 Rue de Paris, 75001 Paris France")).toEqual({ code: "FR", eu: true });
    expect(detectCountry("Via Roma 1, Milano")).toBeNull();
    expect(detectCountry(null)).toBeNull();
  });
});

describe("Pruefregeln (rein)", () => {
  const base: ComplianceInput = {
    status: "draft",
    currentComplianceStatus: "missing",
    ...EU_GPSR,
    euResponsibleName: null,
    euResponsibleAddress: null,
    euResponsibleEmail: null,
    ceMarking: null,
    safetyDocUrl: null,
    categorySlugs: [],
    imageCount: 1,
    imageRights: "own",
    safetyWarnings: { it: "Tenere lontano dalla portata dei bambini." },
    defaultLocale: "it",
    shopLocales: ["it", "de"],
  };

  it("EU-Hersteller mit Adresse, Kontakt, Warnhinweis it und Bild: nur Hinweise", () => {
    const issues = evaluateCompliance(base);
    expect(issues.filter((i) => i.severity === "blocking")).toEqual([]);
    expect(issues.map((i) => i.code)).toEqual(["safety_warnings_translation_missing"]);
  });

  it("Hersteller ausserhalb der EU: EU-Verantwortlicher ist Pflicht", () => {
    const issues = evaluateCompliance({ ...base, manufacturerAddress: "No. 8 Road, Shenzhen, China" });
    expect(issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(["manufacturer_outside_eu", "eu_responsible_name_missing", "eu_responsible_address_missing", "eu_responsible_contact_missing"]),
    );
    const ok = evaluateCompliance({
      ...base,
      manufacturerAddress: "No. 8 Road, Shenzhen, China",
      euResponsibleName: "Rappresentante UE S.r.l.",
      euResponsibleAddress: "Via Verdi 2, 00100 Roma, Italia",
      euResponsibleEmail: "ue@rappresentante.example",
    });
    expect(ok.filter((i) => i.severity === "blocking")).toEqual([]);
  });

  it("Herstellerland nicht erkennbar: EU-Verantwortlicher verlangt (nicht raten)", () => {
    const issues = evaluateCompliance({ ...base, manufacturerAddress: "Via Roma 1, Milano" });
    expect(issues.map((i) => i.code)).toContain("manufacturer_country_unknown");
    expect(issues.map((i) => i.code)).toContain("eu_responsible_name_missing");
  });

  it("fehlende Angaben, fehlendes Bild, ungueltiger Kontakt, CE-Hinweis je Kategorie", () => {
    const issues = evaluateCompliance({
      ...base,
      manufacturerName: null,
      manufacturerEmail: "keine-mail",
      safetyWarnings: {},
      imageCount: 0,
      categorySlugs: ["utensili"],
      safetyDocUrl: "http://unsicher.example/doc.pdf",
    });
    const codes = issues.map((i) => `${i.code}:${i.severity}`);
    expect(codes).toEqual(
      expect.arrayContaining([
        "manufacturer_name_missing:blocking",
        "manufacturer_contact_invalid:blocking",
        "safety_warnings_missing:blocking",
        "image_missing:blocking",
        "ce_marking_unknown:warning",
        "safety_doc_url_invalid:warning",
      ]),
    );
  });
});

describe("checkProduct / recheckAll", () => {
  it("speichert Status und Befunde; vollstaendige Angaben ergeben ok", async () => {
    const { productId } = await seedProduct(db, {
      gpsr: EU_GPSR,
      images: ["https://cdn.example/img.jpg"],
      translations: [{ locale: "it", name: "Prodotto", safetyWarnings: "Avvertenza" }],
    });
    const result = await checkProduct(productId);
    expect(result.status).toBe("ok");
    const row = (await db.select().from(products).where(eq(products.id, productId)))[0]!;
    expect(row.complianceStatus).toBe("ok");
    expect(row.complianceCheckedAt).not.toBeNull();
    // Bildrechte unbekannt -> Hinweis
    expect(row.complianceIssues.map((i) => i.code)).toContain("image_rights_unknown");

    await setImageRights(productId, "own");
    const again = await checkProduct(productId);
    expect(again.issues.map((i) => i.code)).not.toContain("image_rights_unknown");
  });

  it("persist=false aendert nichts", async () => {
    const { productId } = await seedProduct(db, {});
    await checkProduct(productId, { persist: false });
    const row = (await db.select().from(products).where(eq(products.id, productId)))[0]!;
    expect(row.complianceCheckedAt).toBeNull();
  });

  it("aktives Produkt ohne Pflichtangaben wird bei blockWithoutGpsr gesperrt und zurueckgezogen", async () => {
    const { productId } = await seedProduct(db, { status: "active" });
    const result = await checkProduct(productId);
    expect(result.status).toBe("blocked");
    const row = (await db.select().from(products).where(eq(products.id, productId)))[0]!;
    expect(row.status).toBe("draft");
    expect(row.complianceStatus).toBe("blocked");
    const events = await db.select().from(controlEvents).where(eq(controlEvents.entityId, productId));
    expect(events.map((e) => e.kind)).toEqual(["product.compliance_blocked"]);
    // Bleibt gesperrt, bis die Angaben vollstaendig sind
    expect((await checkProduct(productId)).status).toBe("blocked");
  });

  it("ohne blockWithoutGpsr nur 'missing', kein Zurueckziehen", async () => {
    await updateSettings({ compliance: { blockWithoutGpsr: false } });
    const { productId } = await seedProduct(db, { status: "active" });
    expect((await checkProduct(productId)).status).toBe("missing");
    expect((await db.select().from(products).where(eq(products.id, productId)))[0]!.status).toBe("active");
  });

  it("Pflege der GPSR-Felder und Warnhinweise mit erneuter Pruefung", async () => {
    const { productId } = await seedProduct(db, { images: ["https://cdn.example/a.jpg"] });
    const first = await updateProductGpsr(productId, { ...EU_GPSR, euResponsibleName: null, euResponsibleAddress: null, euResponsibleEmail: null, ceMarking: true, safetyDocUrl: null });
    expect(first.issues.map((i) => i.code)).toContain("safety_warnings_missing");
    const second = await updateSafetyTexts(productId, { locale: "it", safetyWarnings: "Non ingerire.", careInstructions: null });
    expect(second.status).toBe("ok");
    await expect(updateSafetyTexts(productId, { locale: "de", safetyWarnings: "x", careInstructions: null })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(updateProductGpsr(productId, { ...EU_GPSR, euResponsibleName: null, euResponsibleAddress: null, euResponsibleEmail: null, ceMarking: null, safetyDocUrl: "http://x.example" })).rejects.toBeTruthy();
    const view = await getComplianceView(productId);
    expect(view.gpsr.ceMarking).toBe(true);
    expect(view.safetyTexts.find((t) => t.locale === "it")?.safetyWarnings).toBe("Non ingerire.");
  });

  it("Bildrechte aus dem uebernommenen Kandidaten gelten als Rueckfall", async () => {
    const supplierId = await seedSupplier(db);
    const { productId } = await seedProduct(db, { supplierId, gpsr: EU_GPSR, images: ["https://cdn.example/a.jpg"], translations: [{ locale: "it", name: "P", safetyWarnings: "A" }] });
    await db.insert(productCandidates).values({ supplierId, supplierSku: "X1", title: "P", imageRights: "supplier_licensed", status: "imported", importedProductId: productId });
    const view = await getComplianceView(productId);
    expect(view.imageRights).toBe("supplier_licensed");

    // Spalte products.image_rights hat Vorrang; ausdrueckliches "unknown" schlaegt den Kandidaten-Rueckfall.
    await setImageRights(productId, "own");
    expect((await db.select().from(products).where(eq(products.id, productId)))[0]?.imageRights).toBe("own");
    expect((await getComplianceView(productId)).imageRights).toBe("own");
    await setImageRights(productId, "unknown");
    expect((await db.select().from(products).where(eq(products.id, productId)))[0]?.imageRights).toBe("unknown");
    expect((await getComplianceView(productId)).imageRights).toBe("unknown");
  });

  it("Bildrechte: Altbestand in settings compliance.image_rights bleibt lesbar, setImageRights schreibt die Spalte", async () => {
    const { productId } = await seedProduct(db, {});
    await db
      .insert(settingsTable)
      .values({ key: "compliance.image_rights", value: { [productId]: "supplier_licensed" } })
      .onConflictDoUpdate({ target: settingsTable.key, set: { value: { [productId]: "supplier_licensed" } } });
    expect((await getComplianceView(productId)).imageRights).toBe("supplier_licensed");
    await setImageRights(productId, "own");
    const [row] = await db.select().from(products).where(eq(products.id, productId));
    expect(row?.imageRights).toBe("own");
    const [map] = await db.select().from(settingsTable).where(eq(settingsTable.key, "compliance.image_rights"));
    expect(map?.value).not.toHaveProperty(productId);
  });

  it("recheckAll zaehlt nach Status, CE-Hinweis je Kategorie", async () => {
    const cat = await seedCategory(db, "utensili");
    await seedProduct(db, { gpsr: EU_GPSR, categoryId: cat, images: ["https://cdn.example/a.jpg"], translations: [{ locale: "it", name: "P", safetyWarnings: "A" }] });
    await seedProduct(db, {});
    const totals = await recheckAll();
    expect(totals).toEqual({ checked: 2, ok: 1, missing: 1, blocked: 0 });
    const okRow = (await db.select().from(products).where(eq(products.categoryId, cat)))[0]!;
    expect(okRow.complianceIssues.map((i) => i.code)).toContain("ce_marking_unknown");
  });

  it("Job-Handler und naechtliche Pruefung sind registriert", async () => {
    const { getJobHandler } = await import("@/server/jobs/registry");
    expect(getJobHandler("compliance.recheck")).not.toBeNull();
    const task = listRecurringTasks().find((t) => t.name === "compliance.nightly");
    await task!.task(new Date("2026-12-02T01:00:00Z"));
    await task!.task(new Date("2026-12-02T01:01:00Z"));
    expect(await db.select().from(jobs).where(eq(jobs.type, "compliance.recheck"))).toHaveLength(1);
  });
});
