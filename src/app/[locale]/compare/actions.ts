"use server";

import { z } from "zod";
import { rateLimitByIp, requestLocale, runShopAction } from "@/components/shop/checkout/server";
import type { ActionResult } from "@/lib/ui/action";
import { getCompareItems, MAX_COMPARE_ITEMS } from "@/server/catalog";
import type { CompareItem } from "@/server/contracts";

/**
 * Daten der Vergleichsseite. Oeffentlich (nur lesend, nur sichtbare Produkte): Die Vergleichsliste selbst
 * lebt im Browser; vom Client kommen nur Produkt-IDs.
 */
const schema = z.object({ productIds: z.array(z.uuid()).max(MAX_COMPARE_ITEMS) });

export async function loadCompareItemsAction(input: { productIds: string[] }): Promise<ActionResult<CompareItem[]>> {
  return runShopAction(async () => {
    await rateLimitByIp("compare", 60, 60);
    const data = schema.parse(input);
    if (data.productIds.length === 0) return [];
    return getCompareItems(data.productIds, await requestLocale());
  });
}
