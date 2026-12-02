import "server-only";
import { sql } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { discountCodes } from "@/db/schema";
import { computeDiscountCents } from "./pricing";

export type DiscountCodeRow = typeof discountCodes.$inferSelect;

export type DiscountCheck =
  | { ok: true; row: DiscountCodeRow; discountCents: number }
  | {
      ok: false;
      reason:
        | "discount_not_found"
        | "discount_inactive"
        | "discount_not_started"
        | "discount_expired"
        | "discount_exhausted"
        | "discount_min_order";
    };

export function normalizeDiscountCode(code: string): string {
  return code.trim().toUpperCase();
}

export async function findDiscountCode(db: DbOrTx, code: string): Promise<DiscountCodeRow | null> {
  const normalized = normalizeDiscountCode(code);
  if (normalized === "") return null;
  const rows = await db
    .select()
    .from(discountCodes)
    .where(sql`upper(${discountCodes.code}) = ${normalized}`)
    .limit(1);
  return rows[0] ?? null;
}

/** Prueft Gueltigkeit (aktiv, Zeitraum, Kontingent, Mindestbestellwert) und berechnet den Rabatt. */
export function checkDiscount(row: DiscountCodeRow | null, subtotalCents: number, now: Date): DiscountCheck {
  if (!row) return { ok: false, reason: "discount_not_found" };
  if (!row.active) return { ok: false, reason: "discount_inactive" };
  if (row.startsAt && row.startsAt.getTime() > now.getTime()) return { ok: false, reason: "discount_not_started" };
  if (row.endsAt && row.endsAt.getTime() <= now.getTime()) return { ok: false, reason: "discount_expired" };
  if (row.maxUses !== null && row.usedCount >= row.maxUses) return { ok: false, reason: "discount_exhausted" };
  if (subtotalCents < row.minOrderCents) return { ok: false, reason: "discount_min_order" };
  return { ok: true, row, discountCents: computeDiscountCents(row.type, row.value, subtotalCents) };
}
