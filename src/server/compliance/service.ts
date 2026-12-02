import "server-only";
import { and, asc, count, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { categories, controlEvents, productCandidates, productImages, productTranslations, products, settings as settingsTable } from "@/db/schema";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { DomainError, type ComplianceIssue, type ComplianceStatus } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { complianceStatusFor, evaluateCompliance, type ImageRights } from "./rules";

/* ------------------------------------------------------------------ */
/* Bildrechte                                                          */
/* ------------------------------------------------------------------ */

/**
 * Bildrechte je Produkt: massgeblich ist products.image_rights. Steht dort "unknown", gilt der Rueckfall
 * (1) Altbestand/ausdrueckliches "unknown" in settings "compliance.image_rights" (Map productId -> Rechte),
 * (2) Bildrechte des Kandidaten, aus dem das Produkt uebernommen wurde, (3) "unknown".
 * Die Migration 0004 hat die Map in die Spalte uebernommen.
 */
export const IMAGE_RIGHTS_KEY = "compliance.image_rights";
const imageRightsSchema = z.enum(["unknown", "supplier_licensed", "own"]);
const imageRightsMapSchema = z.record(z.string(), imageRightsSchema);

async function readImageRightsMap(db: DbOrTx): Promise<Record<string, ImageRights>> {
  const rows = await db.select().from(settingsTable).where(eq(settingsTable.key, IMAGE_RIGHTS_KEY)).limit(1);
  const parsed = imageRightsMapSchema.safeParse(rows[0]?.value ?? {});
  return parsed.success ? parsed.data : {};
}

export async function getImageRights(productIds: string[], tx?: DbOrTx): Promise<Map<string, ImageRights>> {
  const db = tx ?? (await getDb());
  const result = new Map<string, ImageRights>();
  if (productIds.length === 0) return result;
  const columns = await db.select({ id: products.id, rights: products.imageRights }).from(products).where(inArray(products.id, productIds));
  const fromColumn = new Map(columns.map((c) => [c.id, c.rights]));
  const map = await readImageRightsMap(db);
  const candidates = await db
    .select({ productId: productCandidates.importedProductId, rights: productCandidates.imageRights })
    .from(productCandidates)
    .where(inArray(productCandidates.importedProductId, productIds));
  const fromCandidate = new Map(candidates.map((c) => [c.productId, c.rights]));
  for (const id of productIds) {
    const column = fromColumn.get(id);
    result.set(id, column && column !== "unknown" ? column : (map[id] ?? fromCandidate.get(id) ?? "unknown"));
  }
  return result;
}

export async function setImageRights(productId: string, rights: ImageRights): Promise<void> {
  const id = z.uuid().parse(productId);
  const value = imageRightsSchema.parse(rights);
  const db = await getDb();
  await requireProduct(db, id);
  await db.transaction(async (tx) => {
    await tx.update(products).set({ imageRights: value, updatedAt: new Date() }).where(eq(products.id, id));
    // Map nur noch fuer ein ausdrueckliches "unknown" (verhindert den Rueckfall auf die Kandidaten-Bildrechte).
    const rows = await tx.select().from(settingsTable).where(eq(settingsTable.key, IMAGE_RIGHTS_KEY)).limit(1).for("update");
    const parsed = imageRightsMapSchema.safeParse(rows[0]?.value ?? {});
    const map = parsed.success ? parsed.data : {};
    const hadEntry = id in map;
    if (value === "unknown") map[id] = value;
    else delete map[id];
    if (value !== "unknown" && !hadEntry) return;
    await tx
      .insert(settingsTable)
      .values({ key: IMAGE_RIGHTS_KEY, value: map })
      .onConflictDoUpdate({ target: settingsTable.key, set: { value: map, updatedAt: new Date() } });
  });
}

/* ------------------------------------------------------------------ */
/* Pflege der GPSR-Angaben                                             */
/* ------------------------------------------------------------------ */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === null || v === "" ? null : v));

export const gpsrInputSchema = z.object({
  manufacturerName: optionalText(200),
  manufacturerAddress: optionalText(1000),
  manufacturerEmail: optionalText(254),
  euResponsibleName: optionalText(200),
  euResponsibleAddress: optionalText(1000),
  euResponsibleEmail: optionalText(254),
  ceMarking: z.boolean().nullable(),
  safetyDocUrl: optionalText(2048).refine((v) => v === null || /^https:\/\/\S+$/.test(v), { message: "Nur https-Adressen sind erlaubt" }),
});
export type GpsrInput = z.input<typeof gpsrInputSchema>;

async function requireProduct(db: DbOrTx, productId: string): Promise<typeof products.$inferSelect> {
  const rows = await db.select().from(products).where(eq(products.id, productId)).limit(1);
  const row = rows[0];
  if (!row) throw new DomainError("product_not_found", `Produkt ${productId} nicht gefunden`, { productId });
  return row;
}

/** Speichert die GPSR-Angaben des Produkts und prueft danach erneut. */
export async function updateProductGpsr(productId: string, input: GpsrInput): Promise<{ before: Partial<typeof products.$inferSelect>; status: ComplianceStatus; issues: ComplianceIssue[] }> {
  const id = z.uuid().parse(productId);
  const data = gpsrInputSchema.parse(input);
  const db = await getDb();
  const before = await requireProduct(db, id);
  await db
    .update(products)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(products.id, id));
  const result = await checkProduct(id);
  return {
    before: {
      manufacturerName: before.manufacturerName,
      manufacturerAddress: before.manufacturerAddress,
      manufacturerEmail: before.manufacturerEmail,
      euResponsibleName: before.euResponsibleName,
      euResponsibleAddress: before.euResponsibleAddress,
      euResponsibleEmail: before.euResponsibleEmail,
      ceMarking: before.ceMarking,
      safetyDocUrl: before.safetyDocUrl,
    },
    ...result,
  };
}

export const safetyTextSchema = z.object({
  locale: z.enum(SUPPORTED_LOCALES),
  safetyWarnings: optionalText(10_000),
  careInstructions: optionalText(10_000),
});
export type SafetyTextInput = z.input<typeof safetyTextSchema>;

/**
 * Warn- und Pflegehinweise einer Sprache. Braucht eine bestehende Uebersetzung (Name), weil die Texte an der
 * Uebersetzung haengen; sonst DomainError("invalid_input").
 */
export async function updateSafetyTexts(productId: string, input: SafetyTextInput): Promise<{ status: ComplianceStatus; issues: ComplianceIssue[] }> {
  const id = z.uuid().parse(productId);
  const data = safetyTextSchema.parse(input);
  const db = await getDb();
  await requireProduct(db, id);
  const updated = await db
    .update(productTranslations)
    .set({ safetyWarnings: data.safetyWarnings, careInstructions: data.careInstructions })
    .where(and(eq(productTranslations.productId, id), eq(productTranslations.locale, data.locale)))
    .returning({ locale: productTranslations.locale });
  if (updated.length === 0) {
    throw new DomainError("invalid_input", `Fuer die Sprache ${data.locale} gibt es noch keine Uebersetzung (Name)`, { locale: data.locale, field: "locale" });
  }
  await db.update(products).set({ updatedAt: new Date() }).where(eq(products.id, id));
  return checkProduct(id);
}

/* ------------------------------------------------------------------ */
/* Pruefung                                                            */
/* ------------------------------------------------------------------ */

type CheckSettings = { blockWithoutGpsr: boolean; defaultLocale: string; locales: readonly string[] };

async function loadCheckSettings(): Promise<CheckSettings> {
  const s = await getSettings();
  return { blockWithoutGpsr: s.compliance.blockWithoutGpsr, defaultLocale: s.shop.defaultLocale, locales: s.shop.locales };
}

async function categorySlugChain(db: DbOrTx, categoryId: string | null): Promise<string[]> {
  if (!categoryId) return [];
  const all = await db.select({ id: categories.id, slug: categories.slug, parentId: categories.parentId }).from(categories);
  const byId = new Map(all.map((c) => [c.id, c]));
  const slugs: string[] = [];
  const seen = new Set<string>();
  let current: string | null = categoryId;
  while (current && !seen.has(current)) {
    seen.add(current);
    const cat = byId.get(current);
    if (!cat) break;
    slugs.push(cat.slug);
    current = cat.parentId;
  }
  return slugs;
}

export type ComplianceCheckResult = { status: ComplianceStatus; issues: ComplianceIssue[]; withdrawn: boolean };

async function checkWith(cfg: CheckSettings, productId: string, persist: boolean): Promise<ComplianceCheckResult> {
  const db = await getDb();
  const product = await requireProduct(db, productId);
  const [translations, imageCountRows, slugs, rights] = await Promise.all([
    db.select({ locale: productTranslations.locale, safetyWarnings: productTranslations.safetyWarnings }).from(productTranslations).where(eq(productTranslations.productId, productId)),
    db.select({ n: count() }).from(productImages).where(eq(productImages.productId, productId)),
    categorySlugChain(db, product.categoryId),
    getImageRights([productId], db),
  ]);
  const issues = evaluateCompliance({
    status: product.status,
    currentComplianceStatus: product.complianceStatus,
    manufacturerName: product.manufacturerName,
    manufacturerAddress: product.manufacturerAddress,
    manufacturerEmail: product.manufacturerEmail,
    euResponsibleName: product.euResponsibleName,
    euResponsibleAddress: product.euResponsibleAddress,
    euResponsibleEmail: product.euResponsibleEmail,
    ceMarking: product.ceMarking,
    safetyDocUrl: product.safetyDocUrl,
    categorySlugs: slugs,
    imageCount: imageCountRows[0]?.n ?? 0,
    imageRights: rights.get(productId) ?? "unknown",
    safetyWarnings: Object.fromEntries(translations.map((t) => [t.locale, t.safetyWarnings])),
    defaultLocale: cfg.defaultLocale,
    shopLocales: cfg.locales,
  });
  const status = complianceStatusFor(issues, { status: product.status, currentComplianceStatus: product.complianceStatus, blockWithoutGpsr: cfg.blockWithoutGpsr });
  let withdrawn = false;
  if (persist) {
    await db.transaction(async (tx) => {
      const mustWithdraw = status === "blocked" && product.status === "active";
      await tx
        .update(products)
        .set({
          complianceStatus: status,
          complianceIssues: issues,
          complianceCheckedAt: new Date(),
          ...(mustWithdraw ? { status: "draft" as const, updatedAt: new Date() } : {}),
        })
        .where(eq(products.id, productId));
      if (mustWithdraw) {
        withdrawn = true;
        await tx.insert(controlEvents).values({
          kind: "product.compliance_blocked",
          severity: "critical",
          message: "Produkt wegen fehlender GPSR-Pflichtangaben aus dem Verkauf genommen",
          data: { codes: issues.filter((i) => i.severity === "blocking").map((i) => i.code) },
          entity: "product",
          entityId: productId,
          actorId: null,
        });
      }
    });
  }
  return { status, issues, withdrawn };
}

/** Vertragsfunktion: prueft und speichert (persist Standard true). */
export async function checkProduct(productId: string, opts?: { persist?: boolean }): Promise<{ status: ComplianceStatus; issues: ComplianceIssue[] }> {
  const id = z.uuid().safeParse(productId);
  if (!id.success) throw new DomainError("product_not_found", `Produkt ${productId} nicht gefunden`, { productId });
  const cfg = await loadCheckSettings();
  const { status, issues } = await checkWith(cfg, id.data, opts?.persist ?? true);
  return { status, issues };
}

/** Job compliance.recheck: alle nicht archivierten (bzw. die genannten) Produkte. */
export async function recheckAll(opts?: { productIds?: string[] }): Promise<{ checked: number; ok: number; missing: number; blocked: number }> {
  const cfg = await loadCheckSettings();
  const db = await getDb();
  const ids = opts?.productIds?.filter((id) => z.uuid().safeParse(id).success);
  const rows = await db
    .select({ id: products.id })
    .from(products)
    .where(ids && ids.length > 0 ? inArray(products.id, ids) : ne(products.status, "archived"))
    .orderBy(asc(products.createdAt));
  const totals = { checked: 0, ok: 0, missing: 0, blocked: 0 };
  for (const row of rows) {
    const result = await checkWith(cfg, row.id, true);
    totals.checked++;
    totals[result.status]++;
  }
  return totals;
}

/** Daten fuer den Reiter "Compliance" der Verwaltung. */
export async function getComplianceView(productId: string): Promise<{
  gpsr: z.output<typeof gpsrInputSchema>;
  imageRights: ImageRights;
  status: ComplianceStatus;
  issues: ComplianceIssue[];
  checkedAt: Date | null;
  safetyTexts: { locale: string; safetyWarnings: string | null; careInstructions: string | null }[];
}> {
  const id = z.uuid().parse(productId);
  const db = await getDb();
  const product = await requireProduct(db, id);
  const [texts, rights] = await Promise.all([
    db
      .select({ locale: productTranslations.locale, safetyWarnings: productTranslations.safetyWarnings, careInstructions: productTranslations.careInstructions })
      .from(productTranslations)
      .where(eq(productTranslations.productId, id)),
    getImageRights([id], db),
  ]);
  return {
    gpsr: {
      manufacturerName: product.manufacturerName,
      manufacturerAddress: product.manufacturerAddress,
      manufacturerEmail: product.manufacturerEmail,
      euResponsibleName: product.euResponsibleName,
      euResponsibleAddress: product.euResponsibleAddress,
      euResponsibleEmail: product.euResponsibleEmail,
      ceMarking: product.ceMarking,
      safetyDocUrl: product.safetyDocUrl,
    },
    imageRights: rights.get(id) ?? "unknown",
    status: product.complianceStatus,
    issues: product.complianceIssues,
    checkedAt: product.complianceCheckedAt,
    safetyTexts: texts,
  };
}
