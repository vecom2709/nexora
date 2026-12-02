import "server-only";
import { and, eq, exists, gte, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { DbOrTx } from "@/db";
import { products, variants } from "@/db/schema";
import { DomainError } from "@/server/contracts";
import { parseInput, uuidSchema } from "./shared";
import { isShopVisible, shopVisibleCondition } from "./visibility";

const stockItemsSchema = z
  .array(z.object({ variantId: uuidSchema, quantity: z.number().int().min(1).max(1_000_000) }))
  .max(500);

/** Fasst Mehrfachnennungen zusammen und sortiert nach ID (feste Sperrreihenfolge gegen Deadlocks). */
function normalize(items: { variantId: string; quantity: number }[]): { variantId: string; quantity: number }[] {
  const totals = new Map<string, number>();
  for (const item of parseInput(stockItemsSchema, items)) {
    totals.set(item.variantId, (totals.get(item.variantId) ?? 0) + item.quantity);
  }
  return [...totals.entries()].map(([variantId, quantity]) => ({ variantId, quantity })).sort((a, b) => a.variantId.localeCompare(b.variantId));
}

/**
 * Reduziert den Bestand atomar. Jede Variante wird mit einem einzigen bedingten UPDATE gebucht,
 * die Pruefung "genug Bestand" findet also in der Datenbank statt (kein Lesen-dann-Schreiben).
 * Alle Positionen laufen in einem Savepoint: schlaegt eine fehl, bleibt keine Teilreservierung zurueck.
 * Bei allowBackorder darf der Bestand negativ werden (offene Nachlieferung), damit releaseStock exakt zurueckbucht.
 */
export async function reserveStock(tx: DbOrTx, items: { variantId: string; quantity: number }[]): Promise<void> {
  const normalized = normalize(items);
  if (normalized.length === 0) return;
  await tx.transaction(async (sp) => {
    for (const { variantId, quantity } of normalized) {
      const activeProduct = sp
        .select({ one: sql`1` })
        .from(products)
        // Nur im Shop sichtbare Produkte sind kaufbar (aktiv, Compliance ok, keine offene/abgelehnte Freigabe).
        .where(and(eq(products.id, variants.productId), shopVisibleCondition()));
      const updated = await sp
        .update(variants)
        .set({ stock: sql`${variants.stock} - ${quantity}`, updatedAt: new Date() })
        .where(
          and(
            eq(variants.id, variantId),
            eq(variants.active, true),
            or(gte(variants.stock, quantity), eq(variants.allowBackorder, true)),
            exists(activeProduct),
          ),
        )
        .returning({ id: variants.id });
      if (updated.length > 0) continue;

      // Ursache bestimmen: nicht (mehr) verkaeuflich oder zu wenig Bestand.
      const rows = await sp
        .select({
          active: variants.active,
          stock: variants.stock,
          status: products.status,
          complianceStatus: products.complianceStatus,
          approvalState: products.approvalState,
        })
        .from(variants)
        .innerJoin(products, eq(products.id, variants.productId))
        .where(eq(variants.id, variantId))
        .limit(1);
      const row = rows[0];
      if (!row || !row.active || !isShopVisible(row)) {
        throw new DomainError("variant_unavailable", `Variante ${variantId} ist nicht verkaeuflich`, { variantId });
      }
      throw new DomainError("out_of_stock", `Nicht genug Bestand fuer Variante ${variantId}`, {
        variantId,
        requested: quantity,
        available: Math.max(0, row.stock),
      });
    }
  });
}

/**
 * Schreibt Bestand wieder gut (Stornierung / abgelaufene Zahlung).
 * Inzwischen geloeschte Varianten werden uebersprungen, damit eine Stornierung nie daran scheitert.
 */
export async function releaseStock(tx: DbOrTx, items: { variantId: string; quantity: number }[]): Promise<void> {
  const normalized = normalize(items);
  if (normalized.length === 0) return;
  await tx.transaction(async (sp) => {
    for (const { variantId, quantity } of normalized) {
      await sp
        .update(variants)
        .set({ stock: sql`${variants.stock} + ${quantity}`, updatedAt: new Date() })
        .where(eq(variants.id, variantId));
    }
  });
}
