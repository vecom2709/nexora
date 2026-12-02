"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { expenseFormSchema } from "@/components/admin/finance/expense-input";
import { formText } from "@/components/admin/finance/inputs";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { createExpense, deleteExpense, updateExpense } from "@/server/accounting";
import { audit, requirePermission } from "@/server/auth";

const idSchema = z.uuid("Ungültige ID der Ausgabe.");
/** Pflicht-Begruendung fuer Aenderungen und Loeschungen (steht in der Aenderungshistorie). */
const reasonSchema = z.string().trim().min(5, "Bitte eine Begründung angeben (mindestens 5 Zeichen).").max(500, "Höchstens 500 Zeichen.");

function readForm(formData: FormData) {
  return expenseFormSchema.parse({
    date: formText(formData, "date"),
    vendor: formText(formData, "vendor"),
    description: formText(formData, "description"),
    category: formText(formData, "category"),
    documentNumber: formText(formData, "documentNumber"),
    net: formText(formData, "net"),
    vat: formText(formData, "vat"),
    vendorCountry: formText(formData, "vendorCountry"),
  });
}

/** Ausgaben fliessen in Journal, Gewinn- und Verlustuebersicht und IVA-Uebersicht ein. */
function revalidateExpenses(): void {
  revalidatePath(ADMIN_ROUTES.expenses, "layout");
  revalidatePath(ADMIN_ROUTES.finance, "layout");
  revalidatePath(ADMIN_ROUTES.reports, "layout");
  revalidatePath(ADMIN_ROUTES.dashboard);
}

export async function createExpenseAction(_prev: ActionResult<{ id: string }> | null, formData: FormData): Promise<ActionResult<{ id: string }>> {
  return runAction(
    async () => {
      const actor = await requirePermission("expenses.write");
      const input = readForm(formData);
      const expense = await createExpense({ ...input, createdBy: actor.id });
      await audit({
        action: "expense.created",
        entity: "expense",
        entityId: expense.id,
        data: { date: expense.date, vendor: expense.vendor, category: expense.category, netCents: expense.netCents, vatCents: expense.vatCents },
        actor,
      });
      revalidateExpenses();
      return { id: expense.id };
    },
    { exposeMessage: true },
  );
}

export async function updateExpenseAction(_prev: ActionResult<{ id: string }> | null, formData: FormData): Promise<ActionResult<{ id: string }>> {
  return runAction(
    async () => {
      const actor = await requirePermission("expenses.write");
      const id = idSchema.parse(formText(formData, "id"));
      const input = readForm(formData);
      const reason = z.object({ reason: reasonSchema }).parse({ reason: formText(formData, "reason") }).reason;
      const expense = await updateExpense(id, input, { reason, actorId: actor.id });
      await audit({
        action: "expense.updated",
        entity: "expense",
        entityId: expense.id,
        data: { date: expense.date, vendor: expense.vendor, category: expense.category, netCents: expense.netCents, vatCents: expense.vatCents, reason },
        actor,
      });
      revalidateExpenses();
      return { id: expense.id };
    },
    { exposeMessage: true },
  );
}

/** Loeschen mit Pflicht-Begruendung; die Journalbuchung bleibt erhalten und wird im Modul per Gegenbuchung storniert. */
export async function deleteExpenseAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      const actor = await requirePermission("expenses.write");
      const id = idSchema.parse(formText(formData, "id"));
      const reason = z.object({ reason: reasonSchema }).parse({ reason: formText(formData, "reason") }).reason;
      await deleteExpense(id, { reason, actorId: actor.id });
      await audit({ action: "expense.deleted", entity: "expense", entityId: id, data: { reason }, actor });
      revalidateExpenses();
    },
    { exposeMessage: true },
  );
}
