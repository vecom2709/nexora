import "server-only";
import { sql } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { orderCounters } from "@/db/schema";

/**
 * Nummernkreise des Kundenservice in order_counters (kind "ticket" bzw. "return").
 * OrdersModule.nextNumber kennt nur "order" und "purchase_order"; deshalb ein eigenes, gleich
 * aufgebautes atomares Upsert. Laeuft in der Transaktion des Aufrufers: rollt sie zurueck, entsteht keine Luecke.
 */
const PREFIX = { ticket: "T", return: "R" } as const;
export type ServiceCounterKind = keyof typeof PREFIX;

const BUSINESS_TIME_ZONE = "Europe/Rome";

/** Kalenderjahr am Unternehmenssitz (Italien). */
export function businessYear(at: Date): number {
  const year = new Intl.DateTimeFormat("en-GB", { timeZone: BUSINESS_TIME_ZONE, year: "numeric" }).format(at);
  return Number(year);
}

export async function nextServiceNumber(tx: DbOrTx, kind: ServiceCounterKind, at: Date = new Date()): Promise<string> {
  const year = businessYear(at);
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
