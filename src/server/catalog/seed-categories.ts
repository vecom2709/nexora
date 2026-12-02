import "server-only";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, categoryTranslations, settings } from "@/db/schema";
import type { Locale } from "@/lib/countries";

/**
 * Grundkategorien von NEXORA (13 Hauptkategorien laut Auftrag). Strukturdaten, keine Beispieldaten:
 * es werden weder Produkte noch Bilder oder Beschreibungen angelegt.
 *
 * Slugs sind italienisch (Sitz und Standardsprache Italien). Namen in it/de/en sind die Auftragsbegriffe;
 * fr/es sind eigene Uebersetzungen der Architektur und sollten vor dem Go-live sprachlich geprueft werden
 * (der Auftrag haette dort auch den englischen Namen erlaubt).
 */
export const SEED_CATEGORIES: readonly { slug: string; names: Record<Locale, string> }[] = [
  { slug: "multimedia", names: { it: "Multimedia", de: "Multimedia", en: "Multimedia", fr: "Multimédia", es: "Multimedia" } },
  {
    slug: "accessori-computer",
    names: { it: "Accessori per computer", de: "Computerzubehör", en: "Computer accessories", fr: "Accessoires informatiques", es: "Accesorios para ordenador" },
  },
  {
    slug: "accessori-smartphone",
    names: { it: "Accessori per smartphone", de: "Smartphone-Zubehör", en: "Smartphone accessories", fr: "Accessoires pour smartphone", es: "Accesorios para smartphone" },
  },
  {
    slug: "accessori-auto-camion",
    names: {
      it: "Accessori per auto e camion",
      de: "Auto- und LKW-Zubehör",
      en: "Car and truck accessories",
      fr: "Accessoires auto et poids lourds",
      es: "Accesorios para coche y camión",
    },
  },
  { slug: "casalinghi", names: { it: "Casalinghi", de: "Haushalt", en: "Household", fr: "Articles ménagers", es: "Artículos para el hogar" } },
  { slug: "cucina", names: { it: "Cucina", de: "Küche", en: "Kitchen", fr: "Cuisine", es: "Cocina" } },
  { slug: "casa-e-giardino", names: { it: "Casa e giardino", de: "Haus und Garten", en: "Home and garden", fr: "Maison et jardin", es: "Casa y jardín" } },
  {
    slug: "forniture-ufficio",
    names: { it: "Forniture per ufficio", de: "Bürobedarf", en: "Office supplies", fr: "Fournitures de bureau", es: "Material de oficina" },
  },
  {
    slug: "accessori-animali",
    names: { it: "Accessori per animali", de: "Haustierzubehör", en: "Pet supplies", fr: "Accessoires pour animaux", es: "Accesorios para mascotas" },
  },
  { slug: "tempo-libero", names: { it: "Tempo libero", de: "Freizeit", en: "Leisure", fr: "Loisirs", es: "Ocio" } },
  { slug: "viaggi", names: { it: "Viaggi", de: "Reisen", en: "Travel", fr: "Voyage", es: "Viajes" } },
  { slug: "utensili", names: { it: "Utensili", de: "Werkzeug", en: "Tools", fr: "Outillage", es: "Herramientas" } },
  { slug: "lifestyle", names: { it: "Lifestyle", de: "Lifestyle", en: "Lifestyle", fr: "Lifestyle", es: "Lifestyle" } },
];

/** Merker in der Tabelle settings: Grunddaten wurden eingespielt (geloeschte Kategorien kehren nicht zurueck). */
export const SEED_CATEGORIES_MARKER = "seed.categories";
const SEED_VERSION = 1;

export type SeedCategoriesResult = { created: number; skipped: number; alreadySeeded: boolean };

/**
 * Legt die Grundkategorien an. Idempotent:
 * - Bereits vorhandene Slugs bleiben unveraendert (gepflegte Namen, Bilder, Reihenfolge werden nie ueberschrieben).
 * - Nach dem ersten Lauf wird ein Merker gesetzt; weitere Laeufe (z. B. bei jedem Deployment ueber
 *   npm run setup) tun nichts, damit bewusst geloeschte Kategorien nicht wieder auftauchen.
 * - force: true ergaenzt fehlende Grundkategorien trotz Merker (vorhandene bleiben unberuehrt).
 */
export async function seedCategories(opts: { force?: boolean } = {}): Promise<SeedCategoriesResult> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const marker = (await tx.select({ key: settings.key }).from(settings).where(eq(settings.key, SEED_CATEGORIES_MARKER)).limit(1))[0];
    if (marker && !opts.force) return { created: 0, skipped: SEED_CATEGORIES.length, alreadySeeded: true };

    const slugs = SEED_CATEGORIES.map((c) => c.slug);
    const existing = new Set((await tx.select({ slug: categories.slug }).from(categories).where(inArray(categories.slug, slugs))).map((r) => r.slug));

    let created = 0;
    for (const [index, entry] of SEED_CATEGORIES.entries()) {
      if (existing.has(entry.slug)) continue;
      const row = (
        await tx
          .insert(categories)
          .values({ slug: entry.slug, position: (index + 1) * 10, active: true })
          .onConflictDoNothing()
          .returning({ id: categories.id })
      )[0];
      if (!row) continue;
      await tx
        .insert(categoryTranslations)
        .values(Object.entries(entry.names).map(([locale, name]) => ({ categoryId: row.id, locale, name })))
        .onConflictDoNothing();
      created += 1;
    }

    const value = { version: SEED_VERSION, at: new Date().toISOString() };
    await tx
      .insert(settings)
      .values({ key: SEED_CATEGORIES_MARKER, value })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });

    return { created, skipped: SEED_CATEGORIES.length - created, alreadySeeded: false };
  });
}
