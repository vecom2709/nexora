import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { variants } from "@/db/schema";
import type { Locale } from "@/lib/countries";
import type { CompareItem, CompareModule } from "@/server/contracts";
import { getRatingSummaries } from "@/server/reviews";
import { localeSchema, parseInput } from "./shared";
import { getProductBySlug, getProductSummariesByIds } from "./storefront";

/** Hoechstzahl der Produkte im Vergleich (die Liste selbst lebt im Browser). */
export const MAX_COMPARE_ITEMS = 4;

/**
 * Vergleichbare Merkmale aus den Optionen der aktiven Varianten: je Merkmal alle vorkommenden Werte,
 * in Reihenfolge der Varianten, durch ", " getrennt. Fehlende Merkmale fehlen (nichts wird ergaenzt).
 */
export function attributesFromVariants(rows: readonly { options: Record<string, string> }[]): Record<string, string> {
  const values = new Map<string, string[]>();
  for (const row of rows) {
    for (const [rawName, rawValue] of Object.entries(row.options ?? {})) {
      if (typeof rawValue !== "string") continue;
      const name = rawName.trim();
      const value = rawValue.trim();
      if (!name || !value) continue;
      const list = values.get(name) ?? [];
      if (!list.includes(value)) list.push(value);
      values.set(name, list);
    }
  }
  const out: Record<string, string> = {};
  for (const [name, list] of values) out[name] = list.join(", ");
  return out;
}

/** Daten fuer die Vergleichsseite: nur sichtbare Produkte, Reihenfolge wie angefragt, hoechstens 4. */
export async function getCompareItems(productIds: string[], locale: Locale): Promise<CompareItem[]> {
  const wantedLocale = parseInput(localeSchema, locale);
  const ids = [...new Set(parseInput(z.array(z.string()).max(50), productIds).filter((id) => z.uuid().safeParse(id).success))].slice(0, MAX_COMPARE_ITEMS);
  if (ids.length === 0) return [];
  const summaries = await getProductSummariesByIds(ids, wantedLocale);
  if (summaries.length === 0) return [];
  const db = await getDb();
  const visibleIds = summaries.map((s) => s.id);
  const [variantRows, ratings, details] = await Promise.all([
    db
      .select({ productId: variants.productId, options: variants.options })
      .from(variants)
      .where(and(inArray(variants.productId, visibleIds), eq(variants.active, true)))
      .orderBy(asc(variants.position), asc(variants.createdAt), asc(variants.id)),
    getRatingSummaries(visibleIds),
    Promise.all(summaries.map((s) => getProductBySlug(s.slug, wantedLocale))),
  ]);
  return summaries.map((summary, index) => {
    const rating = ratings[summary.id];
    return {
      productId: summary.id,
      slug: summary.slug,
      name: summary.name,
      imageUrl: summary.imageUrl,
      fromPriceCents: summary.fromPriceCents,
      available: summary.available,
      brand: summary.brand,
      categoryName: details[index]?.categoryName ?? null,
      attributes: attributesFromVariants(variantRows.filter((v) => v.productId === summary.id)),
      rating: rating && rating.count > 0 ? rating : null,
    };
  });
}

const _contract: CompareModule = { getCompareItems };
void _contract;
