"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { formText } from "@/components/admin/finance/inputs";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { MEDIA_NAME_RE, isMediaName, mediaUrl } from "@/lib/media";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { getDb } from "@/db";
import { categories } from "@/db/schema";
import { audit, requirePermission } from "@/server/auth";
import { DomainError } from "@/server/contracts";
import { deleteMedia, mediaExists } from "@/server/media";
import { getSettings, updateSettings } from "@/server/settings";

const mediaField = z.union([z.literal(""), z.string().regex(MEDIA_NAME_RE, { message: "Bitte ein Bild aus der Medienbibliothek wählen." })]);

const localized = (max: number) =>
  z.object(
    Object.fromEntries(
      SUPPORTED_LOCALES.map((locale) => [locale, z.string().trim().max(max, { message: `Höchstens ${max} Zeichen.` })]),
    ) as Record<(typeof SUPPORTED_LOCALES)[number], z.ZodString>,
  );

const storefrontFormSchema = z.object({
  hero: z.object({ image: mediaField, intensity: z.enum(["subtle", "medium", "strong"]) }),
  brand: z.object({ image: mediaField, eyebrow: localized(60), title: localized(120), text: localized(600) }),
});

function localizedFrom(formData: FormData, prefix: string): Record<string, string> {
  return Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, formText(formData, `${prefix}.${locale}`)]));
}

export async function updateStorefrontAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      const actor = await requirePermission("settings.write");
      const storefront = storefrontFormSchema.parse({
        hero: { image: formText(formData, "hero.image"), intensity: formText(formData, "hero.intensity") },
        brand: {
          image: formText(formData, "brand.image"),
          eyebrow: localizedFrom(formData, "brand.eyebrow"),
          title: localizedFrom(formData, "brand.title"),
          text: localizedFrom(formData, "brand.text"),
        },
      });
      for (const image of [storefront.hero.image, storefront.brand.image]) {
        if (image && !(await mediaExists(image))) throw new DomainError("media_not_found", "Das gewählte Bild gibt es nicht mehr.");
      }
      await updateSettings({ storefront });
      await audit({
        action: "settings.storefront_updated",
        entity: "settings",
        entityId: "storefront",
        data: { heroImage: storefront.hero.image, intensity: storefront.hero.intensity, brandImage: storefront.brand.image },
        actor,
      });
      revalidatePath("/", "layout");
    },
    { exposeMessage: true },
  );
}

/** Loescht ein Bild, sofern es weder auf der Startseite noch bei einer Kategorie verwendet wird. */
export async function deleteMediaAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      const actor = await requirePermission("settings.write");
      const name = formText(formData, "name");
      if (!isMediaName(name)) throw new DomainError("media_not_found", "Das Bild wurde nicht gefunden.");

      const settings = await getSettings();
      if (settings.storefront.hero.image === name || settings.storefront.brand.image === name) {
        throw new DomainError("media_in_use", "Das Bild wird auf der Startseite verwendet. Bitte dort zuerst ein anderes Bild wählen.");
      }
      const db = await getDb();
      const used = await db.select({ id: categories.id }).from(categories).where(eq(categories.imageUrl, mediaUrl(name))).limit(1);
      if (used.length > 0) throw new DomainError("media_in_use", "Das Bild wird bei einer Kategorie verwendet. Bitte dort zuerst entfernen.");

      await deleteMedia(name);
      await audit({ action: "media.deleted", entity: "media", entityId: name, data: {}, actor });
      revalidatePath("/admin/settings/storefront");
    },
    { exposeMessage: true },
  );
}
