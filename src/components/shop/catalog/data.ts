import "server-only";
import { unstable_rethrow } from "next/navigation";
import { cache } from "react";
import { env } from "@/lib/env";
import type { Locale } from "@/lib/countries";
import { getCategoryBySlug, getProductBySlug, listCategories } from "@/server/catalog";
import { listShippingRates } from "@/server/checkout";
import type { CatalogCategory } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { deliveryWindow } from "./listing";

/** Je Anfrage nur ein Datenbankzugriff, auch wenn generateMetadata und die Seite dieselben Daten brauchen. */
export const loadProduct = cache((slug: string, locale: Locale) => getProductBySlug(slug, locale));
export const loadCategory = cache((slug: string, locale: Locale) => getCategoryBySlug(slug, locale));
export const loadCategories = cache((locale: Locale) => listCategories(locale));

/** Slug aus dem Pfadsegment; Next liefert dynamische Segmente URL-kodiert. Ungueltiges ergibt null (-> 404). */
export function decodeSlug(raw: string): string | null {
  let slug: string;
  try {
    slug = decodeURIComponent(raw);
  } catch {
    return null;
  }
  slug = slug.trim();
  return slug.length > 0 && slug.length <= 200 ? slug : null;
}

/** Kette von der Wurzel bis zur Kategorie (einschliesslich). Unbekannte Kategorie: leere Kette. */
export function categoryTrail(categories: readonly CatalogCategory[], slug: string | null): CatalogCategory[] {
  if (!slug) return [];
  const byId = new Map(categories.map((category) => [category.id, category]));
  const trail: CatalogCategory[] = [];
  const seen = new Set<string>();
  let current = categories.find((category) => category.slug === slug);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    trail.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return trail;
}

/** Oeffentliche Basisadresse ohne abschliessenden Schraegstrich. */
export function siteOrigin(): string {
  try {
    return new URL(env().APP_URL).origin;
  } catch {
    return "http://localhost:3000";
  }
}

/**
 * Versanddauer (Spanne ueber alle aktiven Tarife in die Lieferlaender des Shops). null = keine passenden Tarife
 * oder Laden fehlgeschlagen - dann wird keine Lieferzeit genannt und es gibt keinen Lieferzeitfilter.
 */
export const loadShippingWindow = cache(async (): Promise<{ min: number; max: number } | null> => {
  try {
    const settings = await getSettings();
    return deliveryWindow(await listShippingRates(), settings.shop.shipToCountries);
  } catch (error) {
    unstable_rethrow(error);
    console.error("[catalog] Versandtarife konnten nicht geladen werden:", error);
    return null;
  }
});
