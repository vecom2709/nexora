import { desc, eq } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { priceHistory, type PriceHistorySource } from "@/db/schema";

/**
 * Schreibt die Preis-Historie fort (Omnibus, siehe omnibus.ts). Aufruf im selben tx wie die Preisaenderung.
 * Ein Eintrag entsteht nur, wenn sich der Preis gegenueber dem letzten Historieneintrag wirklich aendert
 * (bzw. wenn noch keiner existiert). Liefert true, wenn geschrieben wurde.
 */
export async function recordPriceChange(
  tx: DbOrTx,
  variantId: string,
  priceCents: number,
  source: PriceHistorySource,
  validFrom: Date = new Date(),
): Promise<boolean> {
  const last = await tx
    .select({ priceCents: priceHistory.priceCents })
    .from(priceHistory)
    .where(eq(priceHistory.variantId, variantId))
    .orderBy(desc(priceHistory.validFrom), desc(priceHistory.id))
    .limit(1);
  if (last[0]?.priceCents === priceCents) return false;
  await tx.insert(priceHistory).values({ variantId, priceCents, validFrom, source });
  return true;
}
