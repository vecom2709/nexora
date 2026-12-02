import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { categories, categoryTranslations, settings } from "@/db/schema";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { SEED_CATEGORIES, SEED_CATEGORIES_MARKER, seedCategories } from "./seed-categories";

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
});

describe("Grundkategorien", () => {
  it("enthaelt die 13 Kategorien des Auftrags mit eindeutigen Slugs und Namen in allen Shop-Sprachen", () => {
    expect(SEED_CATEGORIES).toHaveLength(13);
    expect(new Set(SEED_CATEGORIES.map((c) => c.slug)).size).toBe(13);
    expect(SEED_CATEGORIES.map((c) => c.names.de)).toEqual([
      "Multimedia",
      "Computerzubehör",
      "Smartphone-Zubehör",
      "Auto- und LKW-Zubehör",
      "Haushalt",
      "Küche",
      "Haus und Garten",
      "Bürobedarf",
      "Haustierzubehör",
      "Freizeit",
      "Reisen",
      "Werkzeug",
      "Lifestyle",
    ]);
    for (const c of SEED_CATEGORIES) {
      expect(c.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      for (const locale of SUPPORTED_LOCALES) expect(c.names[locale].trim().length, `${c.slug}/${locale}`).toBeGreaterThan(0);
    }
  });

  it("legt fehlende Kategorien an, ueberschreibt gepflegte nicht und ist idempotent", async () => {
    // Bereits gepflegte Kategorie mit eigenem Namen und eigener Position.
    const [own] = await db.insert(categories).values({ slug: "cucina", position: 999, active: false }).returning();
    await db.insert(categoryTranslations).values({ categoryId: own!.id, locale: "it", name: "La mia cucina" });

    const first = await seedCategories();
    expect(first).toEqual({ created: 12, skipped: 1, alreadySeeded: false });
    const kitchen = (await db.select().from(categories).where(eq(categories.slug, "cucina")))[0];
    expect(kitchen).toMatchObject({ position: 999, active: false });
    const kitchenNames = await db.select().from(categoryTranslations).where(eq(categoryTranslations.categoryId, own!.id));
    expect(kitchenNames.map((t) => t.name)).toEqual(["La mia cucina"]);

    const travel = (await db.select().from(categories).where(eq(categories.slug, "viaggi")))[0]!;
    const travelNames = await db.select().from(categoryTranslations).where(eq(categoryTranslations.categoryId, travel.id));
    expect(Object.fromEntries(travelNames.map((t) => [t.locale, t.name]))).toMatchObject({ it: "Viaggi", de: "Reisen", en: "Travel" });

    // Zweiter Lauf: nichts passiert; eine geloeschte Kategorie kehrt nicht zurueck.
    await db.delete(categories).where(eq(categories.slug, "lifestyle"));
    expect(await seedCategories()).toEqual({ created: 0, skipped: 13, alreadySeeded: true });
    expect(await db.select().from(categories).where(eq(categories.slug, "lifestyle"))).toHaveLength(0);
    expect(await db.select().from(settings).where(eq(settings.key, SEED_CATEGORIES_MARKER))).toHaveLength(1);

    // force ergaenzt nur Fehlendes.
    expect(await seedCategories({ force: true })).toEqual({ created: 1, skipped: 12, alreadySeeded: false });
    expect(await db.select().from(categories)).toHaveLength(13);
  });
});
