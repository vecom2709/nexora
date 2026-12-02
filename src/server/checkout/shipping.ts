import "server-only";
import { eq } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { shippingRates } from "@/db/schema";
import type { ShippingOption } from "@/server/contracts";

export function normalizeCountry(country: string): string {
  return country.trim().toUpperCase();
}

/**
 * Passende Versandarten fuer Land und Gesamtgewicht. Versandkostenfrei, sobald die
 * Zwischensumme nach Rabatt den Schwellwert des Tarifs erreicht.
 */
export async function findShippingOptions(
  db: DbOrTx,
  input: { country: string; weightGrams: number; subtotalAfterDiscountCents: number },
): Promise<ShippingOption[]> {
  const country = normalizeCountry(input.country);
  const rates = await db.select().from(shippingRates).where(eq(shippingRates.active, true));
  return rates
    .filter(
      (r) =>
        r.countries.some((c) => c.toUpperCase() === country) &&
        input.weightGrams >= r.minWeightGrams &&
        (r.maxWeightGrams === null || input.weightGrams <= r.maxWeightGrams),
    )
    .map((r) => ({
      rateId: r.id,
      name: r.name,
      priceCents: r.freeAboveCents !== null && input.subtotalAfterDiscountCents >= r.freeAboveCents ? 0 : r.priceCents,
      deliveryDaysMin: r.deliveryDaysMin,
      deliveryDaysMax: r.deliveryDaysMax,
    }))
    .sort((a, b) => a.priceCents - b.priceCents || a.deliveryDaysMin - b.deliveryDaysMin || a.name.localeCompare(b.name));
}
