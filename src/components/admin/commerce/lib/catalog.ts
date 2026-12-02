/**
 * Reine Hilfen fuer Kategorien und Produkte in der Verwaltung (ohne Serverabhaengigkeit, testbar).
 */
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";

export type CategoryLike = {
  id: string;
  slug: string;
  parentId: string | null;
  position: number;
  createdAt: Date;
  translations: { locale: Locale; name: string }[];
};

/** Name in der Standardsprache, sonst erste vorhandene Uebersetzung, sonst der Slug. */
export function displayName(entity: { slug: string; translations: { locale: Locale; name: string }[] }, defaultLocale: Locale): string {
  return entity.translations.find((t) => t.locale === defaultLocale)?.name ?? entity.translations[0]?.name ?? entity.slug;
}

function bySiblingOrder<T extends CategoryLike>(a: T, b: T): number {
  return a.position - b.position || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}

/** Geschwister (gleiche Oberkategorie) in Anzeigereihenfolge. */
export function siblingsOf<T extends CategoryLike>(categories: readonly T[], parentId: string | null): T[] {
  return categories.filter((category) => category.parentId === parentId).sort(bySiblingOrder);
}

export type CategoryNode<T extends CategoryLike> = { category: T; depth: number; index: number; siblingCount: number };

/**
 * Baum als flache Liste in Anzeigereihenfolge (Tiefensuche). Kategorien, deren Oberkategorie fehlt,
 * erscheinen auf der obersten Ebene - so geht in der Anzeige nichts verloren.
 */
export function flattenCategoryTree<T extends CategoryLike>(categories: readonly T[]): CategoryNode<T>[] {
  const ids = new Set(categories.map((category) => category.id));
  const normalized = categories.map((category) => (category.parentId !== null && !ids.has(category.parentId) ? { ...category, parentId: null } : category));
  const out: CategoryNode<T>[] = [];
  const seen = new Set<string>();
  const visit = (parentId: string | null, depth: number) => {
    const siblings = siblingsOf(normalized, parentId);
    siblings.forEach((category, index) => {
      if (seen.has(category.id)) return;
      seen.add(category.id);
      out.push({ category, depth, index, siblingCount: siblings.length });
      visit(category.id, depth + 1);
    });
  };
  visit(null, 0);
  // Zyklen (duerfte es nicht geben) nicht verschlucken.
  for (const category of normalized) {
    if (!seen.has(category.id)) out.push({ category, depth: 0, index: 0, siblingCount: 1 });
  }
  return out;
}

/** Die Kategorie selbst und alle ihre Unterkategorien (als Oberkategorie nicht waehlbar). */
export function descendantIds(categories: readonly CategoryLike[], rootId: string): Set<string> {
  const result = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const category of categories) {
      if (category.parentId !== null && result.has(category.parentId) && !result.has(category.id)) {
        result.add(category.id);
        grew = true;
      }
    }
  }
  return result;
}

/** Auswahlliste "Oberkategorie" bzw. "Kategorie": eingerueckt nach Ebene. */
export function categoryOptions<T extends CategoryLike>(categories: readonly T[], defaultLocale: Locale, exclude: ReadonlySet<string> = new Set()): { value: string; label: string }[] {
  return flattenCategoryTree(categories)
    .filter((node) => !exclude.has(node.category.id))
    .map((node) => ({ value: node.category.id, label: `${"— ".repeat(node.depth)}${displayName(node.category, defaultLocale)}` }));
}

/** Sprachen, fuer die noch kein Name hinterlegt ist. */
export function missingLocales(translations: readonly { locale: Locale; name: string }[]): Locale[] {
  return SUPPORTED_LOCALES.filter((locale) => !translations.some((t) => t.locale === locale && t.name.trim() !== ""));
}

/* ------------------------------------------------------------------ */
/* Aktivierungsvoraussetzungen                                         */
/* ------------------------------------------------------------------ */

export type ReadinessItem = { key: string; label: string; ok: boolean; required: boolean; hint?: string };

export type ReadinessInput = {
  categoryId: string | null;
  supplierId: string | null;
  translations: { locale: Locale; name: string; description: string }[];
  images: unknown[];
  variants: { active: boolean; priceCents: number; costCents: number; stock: number; allowBackorder: boolean; weightGrams: number }[];
};

/**
 * Voraussetzungen fuer das Aktivieren eines Produkts. Die beiden Pflichtpunkte entsprechen der Pruefung
 * des Katalogmoduls (product_not_activatable); die uebrigen sind Empfehlungen.
 */
export function productReadiness(product: ReadinessInput, defaultLocale: Locale, localeLabel: string): ReadinessItem[] {
  const sellable = product.variants.filter((variant) => variant.active && variant.priceCents > 0);
  const defaultTranslation = product.translations.find((t) => t.locale === defaultLocale);
  const missing = missingLocales(product.translations);
  return [
    {
      key: "default_name",
      label: `Name in der Standardsprache (${localeLabel})`,
      ok: defaultTranslation !== undefined && defaultTranslation.name.trim() !== "",
      required: true,
    },
    { key: "sellable_variant", label: "Mindestens eine aktive Variante mit Preis über 0", ok: sellable.length > 0, required: true },
    {
      key: "description",
      label: "Beschreibung in der Standardsprache",
      ok: defaultTranslation !== undefined && defaultTranslation.description.trim() !== "",
      required: false,
    },
    {
      key: "translations",
      label: "Übersetzungen in allen fünf Sprachen",
      ok: missing.length === 0,
      required: false,
      hint: missing.length > 0 ? `Es fehlen: ${missing.join(", ").toUpperCase()}. Fehlende Sprachen zeigen die Standardsprache.` : undefined,
    },
    { key: "image", label: "Mindestens ein Bild", ok: product.images.length > 0, required: false },
    { key: "category", label: "Kategorie zugeordnet", ok: product.categoryId !== null, required: false },
    {
      key: "supplier",
      label: "Lieferant zugeordnet",
      ok: product.supplierId !== null,
      required: false,
      hint: product.supplierId === null ? "Ohne Lieferant entsteht für Bestellungen keine Lieferantenbestellung." : undefined,
    },
    {
      key: "cost",
      label: "Einkaufspreis bei allen aktiven Varianten",
      ok: sellable.length > 0 && sellable.every((variant) => variant.costCents > 0),
      required: false,
      hint: "Ohne Einkaufspreis lässt sich keine Marge berechnen.",
    },
    {
      key: "weight",
      label: "Gewicht bei allen aktiven Varianten",
      ok: sellable.length > 0 && sellable.every((variant) => variant.weightGrams > 0),
      required: false,
      hint: "Das Gewicht bestimmt den Versandtarif.",
    },
    {
      key: "stock",
      label: "Bestand vorhanden oder Nachlieferung erlaubt",
      ok: sellable.some((variant) => variant.stock > 0 || variant.allowBackorder),
      required: false,
      hint: "Ohne Bestand erscheint das Produkt als nicht lieferbar.",
    },
  ];
}
