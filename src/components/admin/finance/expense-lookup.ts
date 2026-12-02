import "server-only";
import { getExpense, type Expense } from "@/server/accounting";

/** Einzelne Ausgabe anhand der ID. `dateHint` bleibt aus Kompatibilitaet mit bestehenden Links erhalten. */
export async function findExpense(id: string, dateHint?: string): Promise<Expense | null> {
  void dateHint;
  return getExpense(id);
}
