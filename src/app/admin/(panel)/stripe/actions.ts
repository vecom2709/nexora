"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { rateLimit, requirePermission } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { DomainError } from "@/server/contracts";
import { syncBalance, syncDisputes, syncPayouts } from "@/server/stripe-account";

type Result = ActionResult<unknown>;

const schema = z.object({ kind: z.enum(["balance", "payouts", "disputes"]) });

/**
 * Stripe-Daten sofort spiegeln (sonst alle 30/60 Minuten per Job). Liest nur bei Stripe und schreibt die Spiegeltabellen;
 * an Stripe selbst wird nichts veraendert.
 */
export async function syncStripeAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("stripe.read");
    const { kind } = schema.parse({ kind: formData.get("kind") });
    await rateLimit(`stripe-sync:${actor.id}`, 10, 60);
    const outcome = kind === "balance" ? await syncBalance() : kind === "payouts" ? await syncPayouts() : await syncDisputes();
    if (outcome.status === "not_connected") throw new DomainError("stripe_not_configured", "Stripe ist nicht verbunden.");
    if (kind === "payouts") {
      const bank = await import("@/server/bank");
      await bank.reconcile({ actorId: actor.id });
    }
    await writeAudit({ action: "stripe.synced", entity: "stripe", entityId: kind, data: { kind, count: outcome.count }, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
    revalidatePath("/admin/stripe");
    revalidatePath("/admin");
    return { status: outcome.status, count: outcome.count };
  });
}
