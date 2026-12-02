"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionError, runAction, type ActionResult } from "@/lib/ui/action";
import { parseDecimalToCents } from "@/lib/money";
import { requirePermission } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { setKillSwitch, setMode, updateLimits, type LimitsInput } from "@/server/control";

type Result = ActionResult<unknown>;

function revalidate(): void {
  revalidatePath("/admin/control");
  revalidatePath("/admin");
}

const modeSchema = z.object({ mode: z.enum(["manual", "semi", "autopilot"]) });

export async function setModeAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("control.write");
    const { mode } = modeSchema.parse({ mode: formData.get("mode") });
    const next = await setMode(mode, actor.id);
    await writeAudit({ action: "control.mode_changed", entity: "settings", entityId: "control", data: { mode: next.mode }, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
    revalidate();
  });
}

const killSwitchSchema = z.object({ area: z.enum(["purchaseOrders", "sales", "adSpend"]), active: z.enum(["true", "false"]) });

export async function setKillSwitchAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("control.killswitch");
    const { area, active } = killSwitchSchema.parse({ area: formData.get("area"), active: formData.get("active") });
    await setKillSwitch(area, active === "true", actor.id);
    await writeAudit({
      action: active === "true" ? "control.killswitch_enabled" : "control.killswitch_disabled",
      entity: "settings",
      entityId: "control",
      data: { area },
      actorId: actor.id,
      actorEmail: actor.email,
      ip: await currentIpOrNull(),
    });
    revalidate();
  });
}

const AMOUNT_FIELDS = ["dailySpend", "monthlySpend", "maxPurchaseOrder", "minLiquidityReserve", "approvalAbove"] as const;
const MAX_CENTS = 100_000_000_00;

/** Euro-Eingabe -> Cent; leer = 0. Feldfehler als Code "invalid_amount" (Oberflaeche uebersetzt). */
function readAmounts(formData: FormData): { values: Record<(typeof AMOUNT_FIELDS)[number], number>; errors: Record<string, string[]> } {
  const values = {} as Record<(typeof AMOUNT_FIELDS)[number], number>;
  const errors: Record<string, string[]> = {};
  for (const name of AMOUNT_FIELDS) {
    const raw = formData.get(name);
    const text = typeof raw === "string" ? raw.trim() : "";
    if (text === "") {
      values[name] = 0;
      continue;
    }
    try {
      if (!/^[\d.,\s€]+$/.test(text)) throw new Error("format");
      const cents = parseDecimalToCents(text);
      if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_CENTS) throw new Error("range");
      values[name] = cents;
    } catch {
      errors[name] = ["invalid_amount"];
    }
  }
  return { values, errors };
}

export async function updateLimitsAction(_: Result | null, formData: FormData): Promise<Result> {
  const { values, errors } = readAmounts(formData);
  if (Object.keys(errors).length > 0) {
    // Berechtigung auch im Fehlerfall pruefen, bevor Details zurueckgehen.
    const denied = await runAction(() => requirePermission("control.write"));
    if (!denied.ok) return denied;
    return actionError("validation", { fieldErrors: errors });
  }
  return runAction(async () => {
    const actor = await requirePermission("control.write");
    const input: LimitsInput = {
      dailySpendCents: values.dailySpend,
      monthlySpendCents: values.monthlySpend,
      maxPurchaseOrderCents: values.maxPurchaseOrder,
      minLiquidityReserveCents: values.minLiquidityReserve,
      purchaseOrdersAboveCents: values.approvalAbove,
      newProductsRequireApproval: formData.get("newProductsRequireApproval") === "on",
    };
    const next = await updateLimits(input, actor.id);
    await writeAudit({
      action: "control.limits_changed",
      entity: "settings",
      entityId: "control",
      data: { limits: next.limits, requireApproval: next.requireApproval },
      actorId: actor.id,
      actorEmail: actor.email,
      ip: await currentIpOrNull(),
    });
    revalidate();
  });
}
