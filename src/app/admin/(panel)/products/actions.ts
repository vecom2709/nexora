"use server";

import { redirect } from "next/navigation";
import { displayName } from "@/components/admin/commerce/lib/catalog";
import {
  formValues,
  idField,
  moveFormSchema,
  moveInList,
  parseVariantForm,
  PRODUCT_BASE_FIELDS,
  PRODUCT_CREATE_FIELDS,
  PRODUCT_IMAGE_FIELDS,
  PRODUCT_TRANSLATION_FIELDS,
  productBaseFormSchema,
  productCreateFormSchema,
  productImageFormSchema,
  productStatusFormSchema,
  productTranslationFormSchema,
  STOCK_FIELDS,
  stockFormSchema,
} from "@/components/admin/commerce/lib/forms";
import { permissionAction } from "@/components/admin/commerce/lib/guard";
import { revalidateAdminAndShop } from "@/components/admin/commerce/lib/revalidate";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { audit, requirePermission } from "@/server/auth";
import {
  addProductImage,
  adjustStock,
  adminGetProduct,
  createProduct,
  createVariant,
  deleteProduct,
  deleteVariant,
  removeProductImage,
  reorderProductImages,
  setProductStatus,
  setStock,
  updateProduct,
  updateVariant,
  upsertProductTranslation,
  type AdminProduct,
} from "@/server/catalog";
import { DomainError, type SessionUser } from "@/server/contracts";
import { getSettings } from "@/server/settings";

type Result = ActionResult<unknown>;

/** Sortiment pflegen: Berechtigung products.write (Rollenmatrix src/lib/permissions.ts). */
function writeAction<T>(fn: (actor: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  return runAction(async () => fn(await requirePermission("products.write")), { exposeMessage: true });
}

const productPath = (id: string) => `${ADMIN_ROUTES.products}/${id}`;

function revalidateProduct(productId: string): void {
  revalidateAdminAndShop(ADMIN_ROUTES.products, productPath(productId), ADMIN_ROUTES.dashboard);
}

function productIdOf(formData: FormData): string {
  return idField.parse(formValues(formData, ["productId"]).productId);
}

async function requireProduct(productId: string): Promise<AdminProduct> {
  const product = await adminGetProduct(productId);
  if (!product) throw new DomainError("product_not_found", "Das Produkt wurde nicht gefunden.");
  return product;
}

/** Variante bzw. Bild muessen zum genannten Produkt gehoeren - IDs aus dem Formular werden nie ungeprueft verwendet. */
function requireVariant(product: AdminProduct, variantId: string) {
  const variant = product.variants.find((row) => row.id === variantId);
  if (!variant) throw new DomainError("variant_not_found", "Die Variante gehört nicht zu diesem Produkt.");
  return variant;
}

/* ------------------------------------------------------------------ */
/* Produkt                                                             */
/* ------------------------------------------------------------------ */

/** Legt das Produkt als Entwurf an; Name und Beschreibung gelten fuer die Standardsprache des Shops. */
export async function createProductAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const input = productCreateFormSchema.parse(formValues(formData, PRODUCT_CREATE_FIELDS));
    const settings = await getSettings();
    const product = await createProduct({
      slug: input.slug,
      brand: input.brand,
      categoryId: input.categoryId,
      supplierId: input.supplierId,
      vatClass: input.vatClass,
      hsCode: input.hsCode,
      originCountry: input.originCountry,
      featured: input.featured,
      translations: [{ locale: settings.shop.defaultLocale, name: input.name, description: input.description }],
    });
    await audit({
      action: "product.created",
      entity: "product",
      entityId: product.id,
      data: { slug: product.slug, name: input.name, supplierId: product.supplierId, categoryId: product.categoryId },
      actor,
    });
    revalidateProduct(product.id);
    redirect(`${productPath(product.id)}?tab=varianten&created=1`);
  });
}

export async function updateProductAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const productId = productIdOf(formData);
    const input = productBaseFormSchema.parse(formValues(formData, PRODUCT_BASE_FIELDS));
    const product = await updateProduct(productId, input);
    await audit({
      action: "product.updated",
      entity: "product",
      entityId: productId,
      data: {
        slug: product.slug,
        brand: product.brand,
        categoryId: product.categoryId,
        supplierId: product.supplierId,
        vatClass: product.vatClass,
        hsCode: product.hsCode,
        originCountry: product.originCountry,
        featured: product.featured,
      },
      actor,
    });
    revalidateProduct(productId);
    return null;
  });
}

export async function saveProductTranslationAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const productId = productIdOf(formData);
    const input = productTranslationFormSchema.parse(formValues(formData, PRODUCT_TRANSLATION_FIELDS));
    await upsertProductTranslation(productId, input);
    await audit({
      action: "product.translation_saved",
      entity: "product",
      entityId: productId,
      data: { locale: input.locale, name: input.name, descriptionLength: input.description.length },
      actor,
    });
    revalidateProduct(productId);
    return null;
  });
}

/** Statuswechsel auf Entwurf bzw. archiviert. Aktivieren laeuft ausschliesslich ueber requestPublishAction. */
export async function setProductStatusAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const input = productStatusFormSchema.parse(formValues(formData, ["productId", "status"]));
    // Veroeffentlichen nur ueber den Publisher (Pruefungen, Freigabe) - siehe intelligence-actions.ts.
    if (input.status === "active") {
      throw new DomainError("invalid_transition", "Aktivieren nur über „Veröffentlichung anfordern“ (Prüfungen und Freigabe).");
    }
    const before = await requireProduct(input.productId);
    const product = await setProductStatus(input.productId, input.status);
    await audit({
      action: "product.status_changed",
      entity: "product",
      entityId: product.id,
      data: { slug: product.slug, from: before.status, to: product.status },
      actor,
    });
    revalidateProduct(product.id);
    return null;
  });
}

/**
 * Produkt loeschen - Berechtigung products.write. Produkte, die in Bestellungen vorkommen, werden vom Katalogmodul
 * stattdessen archiviert (Bestellungen und Belege bleiben vollstaendig).
 */
export async function deleteProductAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return permissionAction("products.write", async (actor) => {
    const productId = productIdOf(formData);
    const product = await requireProduct(productId);
    const settings = await getSettings();
    const { outcome } = await deleteProduct(productId);
    await audit({
      action: outcome === "deleted" ? "product.deleted" : "product.archived_instead_of_deleted",
      entity: "product",
      entityId: productId,
      data: { slug: product.slug, name: displayName(product, settings.shop.defaultLocale), variants: product.variants.map((v) => v.sku) },
      actor,
    });
    revalidateProduct(productId);
    redirect(outcome === "deleted" ? `${ADMIN_ROUTES.products}?deleted=1` : `${productPath(productId)}?tab=status&archived=1`);
  });
}

/* ------------------------------------------------------------------ */
/* Bilder                                                              */
/* ------------------------------------------------------------------ */

export async function addProductImageAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const productId = productIdOf(formData);
    const input = productImageFormSchema.parse(formValues(formData, PRODUCT_IMAGE_FIELDS));
    const image = await addProductImage(productId, input);
    await audit({ action: "product.image_added", entity: "product", entityId: productId, data: { imageId: image.id, url: image.url }, actor });
    revalidateProduct(productId);
    return null;
  });
}

export async function removeProductImageAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const productId = productIdOf(formData);
    const imageId = idField.parse(formValues(formData, ["imageId"]).imageId);
    const product = await requireProduct(productId);
    const image = product.images.find((row) => row.id === imageId);
    if (!image) throw new DomainError("image_not_found", "Das Bild gehört nicht zu diesem Produkt.");
    await removeProductImage(imageId);
    await audit({ action: "product.image_removed", entity: "product", entityId: productId, data: { imageId, url: image.url }, actor });
    revalidateProduct(productId);
    return null;
  });
}

/** Bild um eine Stelle verschieben; das erste Bild ist das Hauptbild. */
export async function moveProductImageAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const productId = productIdOf(formData);
    const input = moveFormSchema.parse(formValues(formData, ["id", "direction"]));
    const product = await requireProduct(productId);
    const order = moveInList(
      [...product.images].sort((a, b) => a.position - b.position).map((image) => image.id),
      input.id,
      input.direction,
    );
    if (order === null) return null;
    await reorderProductImages(productId, order);
    await audit({ action: "product.images_reordered", entity: "product", entityId: productId, data: { order }, actor });
    revalidateProduct(productId);
    return null;
  });
}

/* ------------------------------------------------------------------ */
/* Varianten und Bestand                                               */
/* ------------------------------------------------------------------ */

/** Variante anlegen (ohne variantId) oder aendern. Preise kommen als Dezimalzahl und werden zu Cent. */
export async function saveVariantAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const productId = productIdOf(formData);
    const rawVariantId = formValues(formData, ["variantId"]).variantId;
    const input = parseVariantForm(formData);
    const product = await requireProduct(productId);

    if (rawVariantId === "") {
      const { id } = await createVariant(productId, input);
      await audit({
        action: "variant.created",
        entity: "product",
        entityId: productId,
        data: { variantId: id, sku: input.sku, priceCents: input.priceCents, costCents: input.costCents, stock: input.stock },
        actor,
      });
      revalidateProduct(productId);
      redirect(`${productPath(productId)}?tab=varianten&saved=1`);
    }

    const variant = requireVariant(product, idField.parse(rawVariantId));
    // Der Bestand wird nie ueber das Variantenformular geaendert, nur atomar ueber die Bestandskorrektur.
    const { stock: _stock, ...patch } = input;
    void _stock;
    await updateVariant(variant.id, patch);
    await audit({
      action: "variant.updated",
      entity: "product",
      entityId: productId,
      data: {
        variantId: variant.id,
        sku: patch.sku,
        priceCents: { from: variant.priceCents, to: patch.priceCents },
        costCents: { from: variant.costCents, to: patch.costCents },
        active: patch.active,
      },
      actor,
    });
    revalidateProduct(productId);
    return null;
  });
}

/** Variante loeschen - Berechtigung products.write. Bereits bestellte Varianten werden stattdessen deaktiviert. */
export async function deleteVariantAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return permissionAction("products.write", async (actor) => {
    const productId = productIdOf(formData);
    const variantId = idField.parse(formValues(formData, ["variantId"]).variantId);
    const variant = requireVariant(await requireProduct(productId), variantId);
    const { outcome } = await deleteVariant(variant.id);
    await audit({
      action: outcome === "deleted" ? "variant.deleted" : "variant.deactivated_instead_of_deleted",
      entity: "product",
      entityId: productId,
      data: { variantId: variant.id, sku: variant.sku },
      actor,
    });
    revalidateProduct(productId);
    redirect(`${productPath(productId)}?tab=varianten&${outcome === "deleted" ? "removed" : "deactivated"}=1`);
  });
}

/** Bestandskorrektur: Zugang/Abgang (atomar) oder gezaehlter Bestand. */
export async function adjustStockAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const input = stockFormSchema.parse(formValues(formData, STOCK_FIELDS));
    const variant = requireVariant(await requireProduct(input.productId), input.variantId);
    const { stock } = input.mode === "set" ? await setStock(variant.id, input.amount) : await adjustStock(variant.id, input.amount);
    await audit({
      action: "variant.stock_changed",
      entity: "product",
      entityId: input.productId,
      data: { variantId: variant.id, sku: variant.sku, mode: input.mode, amount: input.amount, from: variant.stock, to: stock },
      actor,
    });
    revalidateProduct(input.productId);
    return null;
  });
}
