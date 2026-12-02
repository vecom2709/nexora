import "server-only";
import { sql } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { orderCounters } from "@/db/schema";
import { DomainError } from "@/server/contracts";

const PREFIX = { order: "O", purchase_order: "PO" } as const;
const BUSINESS_TIME_ZONE = "Europe/Rome";

/** Kalenderdatum (YYYY-MM-DD) am Unternehmenssitz. */
export function businessDate(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function businessYear(at: Date): number {
  return Number(businessDate(at).slice(0, 4));
}

/**
 * Naechste fortlaufende Nummer je Art und Jahr. Ein einziges atomares Upsert: nebenlaeufige Aufrufe
 * warten auf die Zeilensperre; rollt die umgebende Transaktion zurueck, entsteht keine Luecke.
 */
export async function nextNumber(tx: DbOrTx, kind: "order" | "purchase_order"): Promise<string> {
  if (kind !== "order" && kind !== "purchase_order") throw new DomainError("validation_failed", "Unbekannter Nummernkreis", { kind });
  const year = businessYear(new Date());
  const rows = await tx
    .insert(orderCounters)
    .values({ kind, year, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [orderCounters.kind, orderCounters.year],
      set: { lastNumber: sql`${orderCounters.lastNumber} + 1` },
    })
    .returning({ lastNumber: orderCounters.lastNumber });
  const n = rows[0]?.lastNumber;
  if (n === undefined) throw new Error("Nummernkreis lieferte keinen Wert");
  return `${PREFIX[kind]}-${year}-${String(n).padStart(6, "0")}`;
}
