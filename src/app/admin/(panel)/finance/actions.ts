"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseSignedAmountToCents } from "@/components/admin/finance/i18n-format";
import { formText } from "@/components/admin/finance/inputs";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { MANUAL_LEDGER_TYPES, createCorrectionEntry, lockAccountingPeriod, reverseLedgerEntry, unlockAccountingPeriod } from "@/server/accounting";
import { currentIpOrNull } from "@/server/auth/audit";
import { requirePermission } from "@/server/auth";
import { DomainError } from "@/server/contracts";

/**
 * Server Actions der Finanzen. Jede Aktion prueft ihre Berechtigung selbst und validiert mit zod;
 * die Module schreiben den Audit-Eintrag in derselben Transaktion wie die Aenderung.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optionalIsoDate = z.union([z.literal(""), isoDate]).transform((v) => (v === "" ? undefined : v));
const optionalUuid = z.union([z.literal(""), z.uuid()]).transform((v) => (v === "" ? null : v));
const reason = z.string().trim().min(5).max(300);

function revalidateFinance(): void {
  revalidatePath(ADMIN_ROUTES.finance, "layout");
  revalidatePath(ADMIN_ROUTES.reports, "layout");
  revalidatePath(ADMIN_ROUTES.expenses, "layout");
}

export async function reverseEntryAction(_prev: ActionResult<{ reversalId: string }> | null, formData: FormData): Promise<ActionResult<{ reversalId: string }>> {
  return runAction(async () => {
    const actor = await requirePermission("finance.write");
    const data = z
      .object({ entryId: z.uuid(), reason, date: optionalIsoDate })
      .parse({ entryId: formText(formData, "entryId"), reason: formText(formData, "reason"), date: formText(formData, "date") });
    const result = await reverseLedgerEntry(data, { id: actor.id, email: actor.email, ip: await currentIpOrNull() });
    revalidateFinance();
    return result;
  });
}

const amountText = (required: boolean) =>
  z.string().transform((value, ctx) => {
    if (value.trim() === "") {
      if (!required) return 0;
      ctx.addIssue({ code: "custom", message: "required" });
      return z.NEVER;
    }
    const cents = parseSignedAmountToCents(value);
    if (cents === null) {
      ctx.addIssue({ code: "custom", message: "invalid_amount" });
      return z.NEVER;
    }
    return cents;
  });

export async function createCorrectionAction(_prev: ActionResult<{ entryId: string }> | null, formData: FormData): Promise<ActionResult<{ entryId: string }>> {
  return runAction(async () => {
    const actor = await requirePermission("finance.write");
    const data = z
      .object({
        date: isoDate,
        type: z.enum(MANUAL_LEDGER_TYPES),
        description: z.string().trim().min(3).max(400),
        amountCents: amountText(true),
        vatCents: amountText(false),
        reason,
        invoiceId: optionalUuid,
        expenseId: optionalUuid,
        paymentId: optionalUuid,
        orderId: optionalUuid,
      })
      .parse({
        date: formText(formData, "date"),
        type: formText(formData, "type"),
        description: formText(formData, "description"),
        amountCents: formText(formData, "amount"),
        vatCents: formText(formData, "vat"),
        reason: formText(formData, "reason"),
        invoiceId: formText(formData, "invoiceId"),
        expenseId: formText(formData, "expenseId"),
        paymentId: formText(formData, "paymentId"),
        orderId: formText(formData, "orderId"),
      });
    const result = await createCorrectionEntry(data, { id: actor.id, email: actor.email, ip: await currentIpOrNull() });
    revalidateFinance();
    return result;
  });
}

const periodFields = { year: z.coerce.number().int().min(2000).max(2200), month: z.coerce.number().int().min(1).max(12) };

export async function lockPeriodAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const actor = await requirePermission("finance.write");
    const data = z
      .object({ ...periodFields, note: z.string().trim().max(500) })
      .parse({ year: formText(formData, "year"), month: formText(formData, "month"), note: formText(formData, "note") });
    await lockAccountingPeriod({ year: data.year, month: data.month, note: data.note || null }, { id: actor.id, email: actor.email, ip: await currentIpOrNull() });
    revalidateFinance();
  });
}

/** Entsperren ist ausschliesslich der Rolle owner vorbehalten (zusaetzlich zur Berechtigung finance.write). */
export async function unlockPeriodAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const actor = await requirePermission("finance.write");
    if (actor.role !== "owner") throw new DomainError("forbidden", "Nur der Eigentuemer darf entsperren", { reason: "owner_only" });
    const data = z
      .object({ ...periodFields, reason })
      .parse({ year: formText(formData, "year"), month: formText(formData, "month"), reason: formText(formData, "reason") });
    await unlockAccountingPeriod(data, { id: actor.id, email: actor.email, ip: await currentIpOrNull() });
    revalidateFinance();
  });
}
