import "server-only";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { productImages, productTranslations, products, variants } from "@/db/schema";
import { writeAudit } from "@/server/auth/audit";
import { DomainError, type ApprovalState, type PublishCheck } from "@/server/contracts";
// Control Center direkt aus events.ts/gate.ts (ohne die Job-Registrierung des Index).
import { recordEvent } from "@/server/control/events";
import { blockingReasons } from "@/server/control/gate";
import { getSettings } from "@/server/settings";

/** Sprachen, in denen Name und Beschreibung vor der Veroeffentlichung vorliegen muessen. */
export const REQUIRED_PUBLISH_LOCALES = ["it", "de", "en"] as const;

const BLOCKING_PRICING_STATUS = ["unknown", "negative_margin", "below_min_profit", "below_min_margin"];

type ProductRow = typeof products.$inferSelect;

function uuidOrThrow(productId: string): string {
  const id = z.uuid().safeParse(productId);
  if (!id.success) throw new DomainError("product_not_found", `Produkt ${productId} nicht gefunden`, { productId });
  return id.data;
}

async function loadProduct(productId: string): Promise<ProductRow> {
  const db = await getDb();
  const rows = await db.select().from(products).where(eq(products.id, productId)).limit(1);
  const row = rows[0];
  if (!row) throw new DomainError("product_not_found", `Produkt ${productId} nicht gefunden`, { productId });
  return row;
}

/**
 * Alle Pruefungen vor der Veroeffentlichung: Recht (Compliance), Pflichtfelder, Uebersetzungen it/de/en,
 * Bild mit geklaerten Rechten, Rentabilitaet (Deckungsbeitrag >= Mindestwerte). persistCompliance speichert
 * das Ergebnis der Compliance-Pruefung am Produkt (beim Anfordern ja, beim Anzeigen nein).
 */
export async function runPublishChecks(productId: string, opts?: { persistCompliance?: boolean }): Promise<PublishCheck[]> {
  const id = uuidOrThrow(productId);
  const product = await loadProduct(id);
  const db = await getDb();
  const settings = await getSettings();
  const [translations, images, variantRows] = await Promise.all([
    db.select().from(productTranslations).where(eq(productTranslations.productId, id)),
    db.select({ id: productImages.id }).from(productImages).where(eq(productImages.productId, id)),
    db.select().from(variants).where(and(eq(variants.productId, id), eq(variants.active, true))).orderBy(asc(variants.position)),
  ]);
  const compliance = await import("@/server/compliance");
  const pricing = await import("@/server/pricing");
  const [complianceResult, rights, evaluations] = await Promise.all([
    compliance.checkProduct(id, { persist: opts?.persistCompliance ?? false }),
    compliance.getImageRights([id]),
    pricing.evaluateProduct(id),
  ]);

  const checks: PublishCheck[] = [];
  const add = (code: string, ok: boolean, severity: PublishCheck["severity"], message?: string | null) => checks.push({ code, ok, severity, message: message ?? null });

  const blockingIssues = complianceResult.issues.filter((i) => i.severity === "blocking").map((i) => i.code);
  add("compliance", complianceResult.status === "ok", "blocking", blockingIssues.length > 0 ? blockingIssues.join(", ") : null);
  add("category", product.categoryId !== null, "blocking");
  add("supplier", product.supplierId !== null, "blocking");

  const sellable = variantRows.filter((v) => v.priceCents > 0);
  add("variants", sellable.length > 0, "blocking");
  const withoutCost = sellable.filter((v) => v.costCents <= 0).map((v) => v.sku);
  add("cost", sellable.length > 0 && withoutCost.length === 0, "blocking", withoutCost.length > 0 ? withoutCost.join(", ") : null);

  const complete = (locale: string) => translations.some((t) => t.locale === locale && t.name.trim() !== "" && t.description.trim() !== "");
  const requiredLocales = [...new Set<string>([...REQUIRED_PUBLISH_LOCALES, settings.shop.defaultLocale])];
  const missingRequired = requiredLocales.filter((l) => !complete(l));
  add("translations", missingRequired.length === 0, "blocking", missingRequired.length > 0 ? missingRequired.join(", ") : null);
  const missingOptional = settings.shop.locales.filter((l) => !requiredLocales.includes(l) && !complete(l));
  add("translations_optional", missingOptional.length === 0, "warning", missingOptional.length > 0 ? missingOptional.join(", ") : null);

  add("images", images.length > 0, "blocking");
  const imageRights = rights.get(id) ?? "unknown";
  add("image_rights", images.length > 0 && imageRights !== "unknown", "blocking", imageRights);

  const sellableIds = new Set(sellable.map((v) => v.id));
  const relevant = evaluations.filter((e) => sellableIds.has(e.variantId));
  const failing = relevant.filter((e) => BLOCKING_PRICING_STATUS.includes(e.status));
  const skuOf = new Map(variantRows.map((v) => [v.id, v.sku]));
  add(
    "profitability",
    relevant.length > 0 && failing.length === 0,
    "blocking",
    failing.length > 0 ? failing.map((e) => `${skuOf.get(e.variantId) ?? e.variantId}: ${e.status}`).join(", ") : null,
  );
  const partial = relevant.filter((e) => e.cost.partial);
  add("profitability_partial", partial.length === 0, "warning", partial.length > 0 ? [...new Set(partial.flatMap((e) => e.cost.unknown))].join(", ") : null);
  const aboveMax = relevant.filter((e) => e.status === "above_max_price");
  add("price_cap", aboveMax.length === 0, "warning", aboveMax.length > 0 ? aboveMax.map((e) => skuOf.get(e.variantId) ?? e.variantId).join(", ") : null);

  add("stock", sellable.some((v) => v.stock > 0 || v.allowBackorder), "warning");
  add("weight", sellable.length > 0 && sellable.every((v) => v.weightGrams > 0), "warning");
  const defaultTranslation = translations.find((t) => t.locale === settings.shop.defaultLocale);
  add("seo", Boolean(defaultTranslation?.seoTitle?.trim()), "warning");
  return checks;
}

export function blockingFailures(checks: readonly PublishCheck[]): string[] {
  return checks.filter((c) => c.severity === "blocking" && !c.ok).map((c) => c.code);
}

async function publishNow(product: ProductRow, actorId: string | null, kind: "product.published" | "product.auto_published", extra?: Record<string, unknown>): Promise<boolean> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(products)
      .set({ status: "active", updatedAt: new Date() })
      .where(and(eq(products.id, product.id), or(eq(products.status, "draft"), eq(products.status, "archived"))))
      .returning({ id: products.id });
    if (updated.length === 0) return false;
    await recordEvent({
      kind,
      severity: "info",
      message: kind === "product.auto_published" ? "Produkt automatisch veroeffentlicht (Autopilot)" : "Produkt veroeffentlicht",
      data: extra,
      entity: "product",
      entityId: product.id,
      actorId,
    }, tx);
    if (kind === "product.auto_published") {
      await writeAudit({ action: "product.auto_published", entity: "product", entityId: product.id, data: extra, actorId: null }, tx);
    }
    return true;
  });
}

/* ------------------------------------------------------------------ */
/* Vertragsfunktionen                                                  */
/* ------------------------------------------------------------------ */

export async function requestPublish(productId: string, actorId: string | null): Promise<{ state: ApprovalState; published: boolean; checks: PublishCheck[] }> {
  const id = uuidOrThrow(productId);
  const product = await loadProduct(id);
  const settings = await getSettings();
  const checks = await runPublishChecks(id, { persistCompliance: true });
  const failures = blockingFailures(checks);
  const db = await getDb();

  if (product.status === "active" && failures.length === 0) return { state: product.approvalState, published: true, checks };
  if (failures.length > 0) {
    await recordEvent({
      kind: "product.publish_blocked",
      severity: "warning",
      message: "Veroeffentlichung abgelehnt: Pruefungen nicht bestanden",
      data: { failures },
      entity: "product",
      entityId: id,
      actorId,
    });
    return { state: product.approvalState, published: false, checks };
  }

  if (settings.control.requireApproval.newProducts && product.approvalState !== "approved") {
    await db.transaction(async (tx) => {
      await tx.update(products).set({ approvalState: "pending", approvedBy: null, approvedAt: null, updatedAt: new Date() }).where(eq(products.id, id));
      await recordEvent({
        kind: "product.approval_requested",
        severity: "info",
        message: "Freigabe fuer die Veroeffentlichung angefordert",
        entity: "product",
        entityId: id,
        actorId,
      }, tx);
    });
    return { state: "pending", published: false, checks };
  }

  const published = await publishNow(product, actorId, "product.published");
  return { state: product.approvalState, published, checks };
}

export async function approve(productId: string, actorId: string, note?: string | null): Promise<{ published: boolean; checks: PublishCheck[] }> {
  const id = uuidOrThrow(productId);
  const actor = z.uuid().parse(actorId);
  const product = await loadProduct(id);
  if (product.approvalState !== "pending") throw new DomainError("approval_not_pending", "Fuer dieses Produkt ist keine Freigabe angefordert", { productId: id, state: product.approvalState });
  const checks = await runPublishChecks(id, { persistCompliance: true });
  const failures = blockingFailures(checks);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.update(products).set({ approvalState: "approved", approvedBy: actor, approvedAt: new Date(), updatedAt: new Date() }).where(eq(products.id, id));
    await recordEvent({
      kind: "product.approved",
      severity: "info",
      message: failures.length === 0 ? "Produkt freigegeben" : "Produkt freigegeben; Veroeffentlichung wartet auf bestandene Pruefungen",
      data: { note: note?.trim() ? note.trim().slice(0, 1000) : null, failures },
      entity: "product",
      entityId: id,
      actorId: actor,
    }, tx);
  });
  if (failures.length > 0) return { published: false, checks };
  const published = await publishNow({ ...product, approvalState: "approved" }, actor, "product.published");
  return { published, checks };
}

export async function reject(productId: string, actorId: string, reason: string): Promise<void> {
  const id = uuidOrThrow(productId);
  const actor = z.uuid().parse(actorId);
  const text = z.string().trim().min(3).max(1000).parse(reason);
  const product = await loadProduct(id);
  if (product.approvalState !== "pending") throw new DomainError("approval_not_pending", "Fuer dieses Produkt ist keine Freigabe angefordert", { productId: id, state: product.approvalState });
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.update(products).set({ approvalState: "rejected", approvedBy: null, approvedAt: null, updatedAt: new Date() }).where(eq(products.id, id));
    await recordEvent({
      kind: "product.rejected",
      severity: "info",
      message: "Freigabe abgelehnt",
      data: { reason: text },
      entity: "product",
      entityId: id,
      actorId: actor,
    }, tx);
  });
}

/**
 * Autopilot: veroeffentlicht Entwuerfe, die freigegeben sind (bzw. keine Freigabe brauchen) und alle Pruefungen
 * bestehen. Ausserhalb des Modus autopilot passiert nichts.
 */
export async function autoPublishEligible(opts?: { limit?: number }): Promise<{ published: string[]; skipped: { productId: string; reasons: string[] }[] }> {
  const limit = Math.min(Math.max(Math.trunc(opts?.limit ?? 50), 1), 500);
  const settings = await getSettings();
  // Gleiche Regel wie ControlModule.assertAllowed("product.publish", { automatic: true }) - hier ohne Sperr-Ereignis,
  // weil dieser Lauf regelmaessig startet und ausserhalb des Autopiloten sonst jedes Mal einen Eintrag schriebe.
  if (blockingReasons(settings.control, "product.publish", { automatic: true }).length > 0) return { published: [], skipped: [] };
  const states: ApprovalState[] = settings.control.requireApproval.newProducts ? ["approved"] : ["approved", "none"];
  const db = await getDb();
  const rows = await db
    .select()
    .from(products)
    .where(and(eq(products.status, "draft"), inArray(products.approvalState, states)))
    .orderBy(asc(products.updatedAt))
    .limit(limit);
  const published: string[] = [];
  const skipped: { productId: string; reasons: string[] }[] = [];
  for (const product of rows) {
    const checks = await runPublishChecks(product.id, { persistCompliance: true });
    const failures = blockingFailures(checks);
    if (failures.length > 0) {
      skipped.push({ productId: product.id, reasons: failures });
      continue;
    }
    if (await publishNow(product, null, "product.auto_published", { approvalState: product.approvalState })) published.push(product.id);
  }
  return { published, skipped };
}

/** Freigabe- und Pruefstatus eines Produkts (fuer die Verwaltung). */
export async function getPublishState(productId: string): Promise<{
  status: ProductRow["status"];
  approvalState: ApprovalState;
  approvedAt: Date | null;
  approvedBy: string | null;
  complianceStatus: ProductRow["complianceStatus"];
}> {
  const product = await loadProduct(uuidOrThrow(productId));
  return {
    status: product.status,
    approvalState: product.approvalState,
    approvedAt: product.approvedAt,
    approvedBy: product.approvedBy,
    complianceStatus: product.complianceStatus,
  };
}

/** Uebersicht der Freigaben fuer die Verwaltung. */
export async function listPendingApprovals(): Promise<{ id: string; slug: string; updatedAt: Date }[]> {
  const db = await getDb();
  return db
    .select({ id: products.id, slug: products.slug, updatedAt: products.updatedAt })
    .from(products)
    .where(eq(products.approvalState, "pending"))
    .orderBy(asc(products.updatedAt));
}
