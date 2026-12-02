"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { requirePermission } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { MATCH_KINDS, matchTransactionManually, reconcile, unmatchTransaction } from "@/server/bank";

type Result = ActionResult<unknown>;

function revalidate(): void {
  revalidatePath("/admin/bank");
  revalidatePath("/admin/stripe");
  revalidatePath("/admin");
}

const matchSchema = z.object({
  id: z.uuid(),
  kind: z.enum(MATCH_KINDS),
  payoutId: z.uuid().optional(),
});

/** Manueller Abgleich einer Kontobewegung. */
export async function matchTransactionAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("finance.write");
    const payoutRaw = formData.get("payoutId");
    const input = matchSchema.parse({
      id: formData.get("id"),
      kind: formData.get("kind"),
      payoutId: typeof payoutRaw === "string" && payoutRaw !== "" ? payoutRaw : undefined,
    });
    const confirmRaw = formData.get("confirmAmountMismatch");
    const confirmAmountMismatch = confirmRaw === "on" || confirmRaw === "true";
    await matchTransactionManually({ bankTransactionId: input.id, kind: input.kind, payoutId: input.payoutId ?? null, actorId: actor.id, confirmAmountMismatch });
    await writeAudit({
      action: "bank.transaction_matched",
      entity: "bank_transaction",
      entityId: input.id,
      data: { kind: input.kind, payoutId: input.payoutId ?? null, confirmAmountMismatch },
      actorId: actor.id,
      actorEmail: actor.email,
      ip: await currentIpOrNull(),
    });
    revalidate();
  });
}

/** Zuordnung aufheben. */
export async function unmatchTransactionAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("finance.write");
    const { id } = z.object({ id: z.uuid() }).parse({ id: formData.get("id") });
    await unmatchTransaction({ bankTransactionId: id, actorId: actor.id });
    await writeAudit({ action: "bank.transaction_unmatched", entity: "bank_transaction", entityId: id, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
    revalidate();
  });
}

/** Automatischen Abgleich erneut ausfuehren (alle offenen Gutschriften). */
export async function reconcileAction(_: Result | null, _formData: FormData): Promise<Result> {
  void _formData;
  return runAction(async () => {
    const actor = await requirePermission("finance.write");
    const result = await reconcile({ actorId: actor.id });
    await writeAudit({ action: "bank.reconciled", entity: "bank", entityId: "reconcile", data: result, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
    revalidate();
    return result;
  });
}
