"use server";

import { revalidateAdminAndShop } from "@/components/admin/commerce/lib/revalidate";
import {
  applyPriceFormSchema,
  approveFormSchema,
  GPSR_FIELDS,
  gpsrFormSchema,
  imageRightsFormSchema,
  readForm,
  rejectFormSchema,
  safetyTextFormSchema,
  seoApplyFormSchema,
  uuidField,
} from "@/components/admin/products/form-parse";
import { permissionAction } from "@/components/admin/products/guard";
import type { ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { adminGetProduct, updateVariant, upsertProductTranslation } from "@/server/catalog";
import { checkProduct, setImageRights, updateProductGpsr, updateSafetyTexts, getImageRights } from "@/server/compliance";
import { DomainError, type SessionUser } from "@/server/contracts";
import { applyRules, evaluateVariant } from "@/server/pricing";
import { approve, blockingFailures, mainFeature, reject, requestPublish, suggestSeoTitle } from "@/server/publisher";

type Result<T = unknown> = ActionResult<T>;

function revalidateProduct(productId: string): void {
  revalidateAdminAndShop(ADMIN_ROUTES.products, `${ADMIN_ROUTES.products}/${productId}`);
}

async function audit(actor: SessionUser, action: string, productId: string, data: Record<string, unknown>): Promise<void> {
  await writeAudit({ action, entity: "product", entityId: productId, data, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
}

function productIdOf(formData: FormData): string {
  return uuidField.parse(readForm(formData, ["productId"]).productId);
}

/* ------------------------------------------------------------------ */
/* Compliance                                                          */
/* ------------------------------------------------------------------ */

export async function saveGpsrAction(_previous: Result | null, formData: FormData): Promise<Result<{ status: string }>> {
  return permissionAction("products.write", async (actor) => {
    const productId = productIdOf(formData);
    const input = gpsrFormSchema.parse(readForm(formData, GPSR_FIELDS));
    const result = await updateProductGpsr(productId, input);
    await audit(actor, "product.gpsr_updated", productId, { before: result.before, after: input, status: result.status });
    revalidateProduct(productId);
    return { status: result.status };
  });
}

export async function saveSafetyTextAction(_previous: Result | null, formData: FormData): Promise<Result<{ status: string }>> {
  return permissionAction("products.write", async (actor) => {
    const productId = productIdOf(formData);
    const input = safetyTextFormSchema.parse(readForm(formData, ["locale", "safetyWarnings", "careInstructions"]));
    const result = await updateSafetyTexts(productId, input);
    await audit(actor, "product.safety_texts_saved", productId, {
      locale: input.locale,
      safetyWarningsLength: input.safetyWarnings?.length ?? 0,
      careInstructionsLength: input.careInstructions?.length ?? 0,
      status: result.status,
    });
    revalidateProduct(productId);
    return { status: result.status };
  });
}

export async function saveImageRightsAction(_previous: Result | null, formData: FormData): Promise<Result<null>> {
  return permissionAction("products.write", async (actor) => {
    const productId = productIdOf(formData);
    const { imageRights } = imageRightsFormSchema.parse(readForm(formData, ["imageRights"]));
    const before = (await getImageRights([productId])).get(productId) ?? "unknown";
    await setImageRights(productId, imageRights);
    await checkProduct(productId);
    await audit(actor, "product.image_rights_set", productId, { from: before, to: imageRights });
    revalidateProduct(productId);
    return null;
  });
}

export async function recheckComplianceAction(_previous: Result | null, formData: FormData): Promise<Result<{ status: string }>> {
  return permissionAction("products.write", async (actor) => {
    const productId = productIdOf(formData);
    const result = await checkProduct(productId);
    await audit(actor, "product.compliance_checked", productId, { status: result.status, codes: result.issues.map((i) => i.code) });
    revalidateProduct(productId);
    return { status: result.status };
  });
}

/* ------------------------------------------------------------------ */
/* Kalkulation                                                         */
/* ------------------------------------------------------------------ */

/** Uebernimmt den empfohlenen Preis fuer eine Variante (Aenderung ueber das Katalogmodul, protokolliert). */
export async function applyRecommendedPriceAction(_previous: Result | null, formData: FormData): Promise<Result<{ priceCents: number }>> {
  return permissionAction("products.write", async (actor) => {
    const { productId, variantId } = applyPriceFormSchema.parse(readForm(formData, ["productId", "variantId"]));
    const product = await adminGetProduct(productId);
    const variant = product?.variants.find((v) => v.id === variantId);
    if (!product || !variant) throw new DomainError("variant_not_found", "Die Variante gehoert nicht zu diesem Produkt.");
    const evaluation = await evaluateVariant(variantId);
    const next = evaluation.recommendation.recommendedPriceCents;
    if (next === null) throw new DomainError("pricing_data_missing", "Keine Preisempfehlung moeglich", { reasons: evaluation.recommendation.reasons });
    await updateVariant(variantId, { priceCents: next });
    await audit(actor, "pricing.recommendation_applied", productId, {
      variantId,
      sku: variant.sku,
      from: variant.priceCents,
      to: next,
      reasons: evaluation.recommendation.reasons,
      ruleId: evaluation.recommendation.ruleId,
    });
    revalidateProduct(productId);
    return { priceCents: next };
  });
}

/** Regeln manuell anwenden: Preisanpassungen und Deaktivierungen protokolliert das Pricing-Modul je Variante. */
export async function applyPricingRulesAction(_previous: Result | null, formData: FormData): Promise<Result<{ adjusted: number; deactivated: number }>> {
  return permissionAction("products.write", async (actor) => {
    const productId = productIdOf(formData);
    const result = await applyRules(productId, { actorId: actor.id });
    await audit(actor, "pricing.rules_applied", productId, { adjusted: result.adjusted, deactivated: result.deactivated, withdrawn: result.withdrawn });
    revalidateProduct(productId);
    return { adjusted: result.adjusted, deactivated: result.deactivated };
  });
}

/* ------------------------------------------------------------------ */
/* Veroeffentlichung                                                   */
/* ------------------------------------------------------------------ */

export async function requestPublishAction(_previous: Result | null, formData: FormData): Promise<Result<{ state: string; published: boolean; failures: string[] }>> {
  return permissionAction("products.write", async (actor) => {
    const productId = productIdOf(formData);
    const result = await requestPublish(productId, actor.id);
    const failures = blockingFailures(result.checks);
    await audit(actor, "product.publish_requested", productId, { state: result.state, published: result.published, failures });
    revalidateProduct(productId);
    return { state: result.state, published: result.published, failures };
  });
}

export async function approveProductAction(_previous: Result | null, formData: FormData): Promise<Result<{ published: boolean }>> {
  return permissionAction("products.publish", async (actor) => {
    const { productId, note } = approveFormSchema.parse(readForm(formData, ["productId", "note"]));
    const result = await approve(productId, actor.id, note);
    await audit(actor, "product.approved", productId, { published: result.published, failures: blockingFailures(result.checks), note });
    revalidateProduct(productId);
    return { published: result.published };
  });
}

export async function rejectProductAction(_previous: Result | null, formData: FormData): Promise<Result<null>> {
  return permissionAction("products.publish", async (actor) => {
    const { productId, reason } = rejectFormSchema.parse(readForm(formData, ["productId", "reason"]));
    await reject(productId, actor.id, reason);
    await audit(actor, "product.rejected", productId, { reason });
    revalidateProduct(productId);
    return null;
  });
}

/* ------------------------------------------------------------------ */
/* SEO                                                                 */
/* ------------------------------------------------------------------ */

/** Regelbasierten SEO-Titel-Vorschlag als seoTitle der Sprache speichern (Name, Beschreibung bleiben unveraendert). */
export async function applySeoSuggestionAction(_previous: Result | null, formData: FormData): Promise<Result<{ seoTitle: string }>> {
  return permissionAction("products.write", async (actor) => {
    const { productId, locale } = seoApplyFormSchema.parse(readForm(formData, ["productId", "locale"]));
    const product = await adminGetProduct(productId);
    if (!product) throw new DomainError("product_not_found", "Das Produkt wurde nicht gefunden.");
    const translation = product.translations.find((t) => t.locale === locale);
    if (!translation || translation.name.trim() === "") throw new DomainError("invalid_input", "Fuer diese Sprache gibt es keinen Produktnamen.", { field: "locale" });
    const seoTitle = suggestSeoTitle({ brand: product.brand, name: translation.name, feature: mainFeature(product.variants.filter((v) => v.active)) });
    await upsertProductTranslation(productId, {
      locale,
      name: translation.name,
      description: translation.description,
      seoTitle,
      seoDescription: translation.seoDescription,
    });
    await audit(actor, "product.seo_title_applied", productId, { locale, from: translation.seoTitle, to: seoTitle });
    revalidateProduct(productId);
    return { seoTitle };
  });
}
