"use server";

import { redirect } from "next/navigation";
import { displayName, siblingsOf } from "@/components/admin/commerce/lib/catalog";
import {
  CATEGORY_BASE_FIELDS,
  CATEGORY_CREATE_FIELDS,
  CATEGORY_TRANSLATION_FIELDS,
  categoryBaseFormSchema,
  categoryCreateFormSchema,
  categoryTranslationFormSchema,
  formValues,
  idField,
  moveFormSchema,
  moveInList,
} from "@/components/admin/commerce/lib/forms";
import { permissionAction } from "@/components/admin/commerce/lib/guard";
import { revalidateAdminAndShop } from "@/components/admin/commerce/lib/revalidate";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { audit, requirePermission } from "@/server/auth";
import { adminListCategories, createCategory, deleteCategory, updateCategory, upsertCategoryTranslation } from "@/server/catalog";
import { DomainError, type SessionUser } from "@/server/contracts";
import { getSettings } from "@/server/settings";

type Result = ActionResult<unknown>;

/** Kategorien pflegen: Berechtigung products.write. */
function writeAction<T>(fn: (actor: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  return runAction(async () => fn(await requirePermission("products.write")), { exposeMessage: true });
}

const categoryPath = (id: string) => `${ADMIN_ROUTES.categories}/${id}`;

async function requireCategory(id: string) {
  const categories = await adminListCategories();
  const category = categories.find((row) => row.id === id);
  if (!category) throw new DomainError("category_not_found", "Die Kategorie wurde nicht gefunden.");
  return { category, categories };
}

/** Kategorie anlegen; Name und Beschreibung gelten fuer die Standardsprache des Shops. */
export async function createCategoryAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const input = categoryCreateFormSchema.parse(formValues(formData, CATEGORY_CREATE_FIELDS));
    const settings = await getSettings();
    const category = await createCategory({
      slug: input.slug,
      parentId: input.parentId,
      position: input.position,
      imageUrl: input.imageUrl,
      active: input.active,
      translations: [{ locale: settings.shop.defaultLocale, name: input.name, description: input.description }],
    });
    await audit({
      action: "category.created",
      entity: "category",
      entityId: category.id,
      data: { slug: category.slug, name: input.name, parentId: category.parentId, active: category.active },
      actor,
    });
    revalidateAdminAndShop(ADMIN_ROUTES.categories);
    redirect(`${categoryPath(category.id)}?created=1`);
  });
}

export async function updateCategoryAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const id = idField.parse(formValues(formData, ["id"]).id);
    const input = categoryBaseFormSchema.parse(formValues(formData, CATEGORY_BASE_FIELDS));
    const category = await updateCategory(id, {
      slug: input.slug,
      parentId: input.parentId,
      position: input.position,
      imageUrl: input.imageUrl,
      active: input.active,
    });
    await audit({
      action: "category.updated",
      entity: "category",
      entityId: id,
      data: { slug: category.slug, parentId: category.parentId, position: category.position, active: category.active, imageUrl: category.imageUrl },
      actor,
    });
    revalidateAdminAndShop(ADMIN_ROUTES.categories, categoryPath(id));
    return null;
  });
}

export async function saveCategoryTranslationAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const id = idField.parse(formValues(formData, ["id"]).id);
    const input = categoryTranslationFormSchema.parse(formValues(formData, CATEGORY_TRANSLATION_FIELDS));
    await upsertCategoryTranslation(id, input);
    await audit({ action: "category.translation_saved", entity: "category", entityId: id, data: { locale: input.locale, name: input.name }, actor });
    revalidateAdminAndShop(ADMIN_ROUTES.categories, categoryPath(id));
    return null;
  });
}

/** Reihenfolge innerhalb der Ebene: tauscht die Kategorie mit ihrem Nachbarn und nummeriert die Ebene neu. */
export async function moveCategoryAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return writeAction(async (actor) => {
    const input = moveFormSchema.parse(formValues(formData, ["id", "direction"]));
    const { category, categories } = await requireCategory(input.id);
    const siblings = siblingsOf(categories, category.parentId);
    const order = moveInList(
      siblings.map((row) => row.id),
      category.id,
      input.direction,
    );
    if (order === null) return null;
    // Nacheinander: jede Aenderung ist ein eigener Modulaufruf (kein Sammelaufruf im Katalogmodul).
    for (const [index, id] of order.entries()) {
      const current = siblings.find((row) => row.id === id);
      if (current && current.position !== index) await updateCategory(id, { position: index });
    }
    await audit({
      action: "category.reordered",
      entity: "category",
      entityId: category.id,
      data: { parentId: category.parentId, direction: input.direction, order },
      actor,
    });
    revalidateAdminAndShop(ADMIN_ROUTES.categories);
    return null;
  });
}

/** Kategorie loeschen - Berechtigung products.write. Zugeordnete Produkte verlieren nur die Zuordnung. */
export async function deleteCategoryAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return permissionAction("products.write", async (actor) => {
    const id = idField.parse(formValues(formData, ["id"]).id);
    const { category } = await requireCategory(id);
    const settings = await getSettings();
    await deleteCategory(id);
    await audit({
      action: "category.deleted",
      entity: "category",
      entityId: id,
      data: { slug: category.slug, name: displayName(category, settings.shop.defaultLocale), productCount: category.productCount },
      actor,
    });
    revalidateAdminAndShop(ADMIN_ROUTES.categories);
    redirect(`${ADMIN_ROUTES.categories}?deleted=1`);
  });
}
