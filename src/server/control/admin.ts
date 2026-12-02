import "server-only";
import { z } from "zod";
import type { ControlMode } from "@/server/contracts";
import { getSettings, updateSettings, type ShopSettings } from "@/server/settings";
import { recordEvent } from "./events";
import { parseControlInput } from "./validation";

/**
 * Einstellungen des Control Centers aendern. Berechtigungen (control.write, control.killswitch) und Audit
 * prueft bzw. schreibt die aufrufende Server Action; hier entsteht der Eintrag im Ereignisprotokoll.
 */

export type ControlState = ShopSettings["control"];
export const KILL_SWITCH_AREAS = ["purchaseOrders", "sales", "adSpend"] as const;
export type KillSwitchArea = (typeof KILL_SWITCH_AREAS)[number];

const MAX_CENTS = 100_000_000_00; // 100 Mio. EUR als Plausibilitaetsgrenze

export async function getControlState(): Promise<ControlState> {
  return (await getSettings()).control;
}

export async function setMode(mode: ControlMode, actorId: string): Promise<ControlState> {
  const v = parseControlInput(z.object({ mode: z.enum(["manual", "semi", "autopilot"]), actorId: z.uuid() }), { mode, actorId });
  const before = await getControlState();
  if (before.mode === v.mode) return before;
  const next = await updateSettings({ control: { mode: v.mode } });
  await recordEvent({
    kind: "mode.changed",
    severity: v.mode === "autopilot" ? "warning" : "info",
    message: `Betriebsmodus: ${before.mode} -> ${v.mode}`,
    data: { from: before.mode, to: v.mode },
    actorId: v.actorId,
  });
  return next.control;
}

export async function setKillSwitch(area: KillSwitchArea, active: boolean, actorId: string): Promise<ControlState> {
  const v = parseControlInput(z.object({ area: z.enum(KILL_SWITCH_AREAS), active: z.boolean(), actorId: z.uuid() }), { area, active, actorId });
  const before = await getControlState();
  if (before.killSwitches[v.area] === v.active) return before;
  const next = await updateSettings({ control: { killSwitches: { [v.area]: v.active } } });
  await recordEvent({
    kind: v.active ? "killswitch.enabled" : "killswitch.disabled",
    severity: v.active ? "critical" : "warning",
    message: `Not-Aus ${v.area}: ${v.active ? "eingeschaltet" : "ausgeschaltet"}`,
    data: { area: v.area, active: v.active },
    actorId: v.actorId,
  });
  return next.control;
}

const centsSchema = z.number().int().min(0).max(MAX_CENTS);

export const limitsSchema = z.object({
  dailySpendCents: centsSchema,
  monthlySpendCents: centsSchema,
  maxPurchaseOrderCents: centsSchema,
  minLiquidityReserveCents: centsSchema,
  purchaseOrdersAboveCents: centsSchema,
  newProductsRequireApproval: z.boolean(),
});
export type LimitsInput = z.infer<typeof limitsSchema>;

/** Limits und Freigaberegeln in einem Schritt (Formular der Control-Center-Seite). */
export async function updateLimits(input: LimitsInput, actorId: string): Promise<ControlState> {
  const v = parseControlInput(limitsSchema, input);
  const actor = parseControlInput(z.uuid(), actorId);
  const before = await getControlState();
  const next = await updateSettings({
    control: {
      limits: {
        dailySpendCents: v.dailySpendCents,
        monthlySpendCents: v.monthlySpendCents,
        maxPurchaseOrderCents: v.maxPurchaseOrderCents,
        minLiquidityReserveCents: v.minLiquidityReserveCents,
      },
      requireApproval: { purchaseOrdersAboveCents: v.purchaseOrdersAboveCents, newProducts: v.newProductsRequireApproval },
    },
  });
  await recordEvent({
    kind: "limits.changed",
    message: "Limits und Freigaberegeln geaendert",
    data: { before: { limits: before.limits, requireApproval: before.requireApproval }, after: { limits: next.control.limits, requireApproval: next.control.requireApproval } },
    actorId: actor,
  });
  return next.control;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Protokolliert eine Aenderung der Control-Einstellungen, die ausserhalb dieses Moduls gespeichert wurde
 * (z. B. Reiter /admin/settings/control), im Ereignisprotokoll - mit denselben Arten wie setMode, setKillSwitch
 * und updateLimits (mode.changed, killswitch.enabled/disabled, limits.changed) und data.source.
 * Speichert selbst nichts. Liefert die Zahl der geschriebenen Eintraege (0 = nichts geaendert).
 */
export async function recordControlSettingsChange(
  before: ControlState,
  after: ControlState,
  actorId: string,
  source: string = "settings",
): Promise<number> {
  const actor = parseControlInput(z.uuid(), actorId);
  const origin = parseControlInput(z.string().trim().min(1).max(100), source);
  let written = 0;
  if (before.mode !== after.mode) {
    await recordEvent({
      kind: "mode.changed",
      severity: after.mode === "autopilot" ? "warning" : "info",
      message: `Betriebsmodus: ${before.mode} -> ${after.mode}`,
      data: { from: before.mode, to: after.mode, source: origin },
      actorId: actor,
    });
    written++;
  }
  for (const area of KILL_SWITCH_AREAS) {
    const was = before.killSwitches[area];
    const now = after.killSwitches[area];
    if (was === now) continue;
    await recordEvent({
      kind: now ? "killswitch.enabled" : "killswitch.disabled",
      severity: now ? "critical" : "warning",
      message: `Not-Aus ${area}: ${now ? "eingeschaltet" : "ausgeschaltet"}`,
      data: { area, active: now, source: origin },
      actorId: actor,
    });
    written++;
  }
  if (!sameJson(before.limits, after.limits) || !sameJson(before.requireApproval, after.requireApproval)) {
    await recordEvent({
      kind: "limits.changed",
      message: "Limits und Freigaberegeln geaendert",
      data: {
        before: { limits: before.limits, requireApproval: before.requireApproval },
        after: { limits: after.limits, requireApproval: after.requireApproval },
        source: origin,
      },
      actorId: actor,
    });
    written++;
  }
  return written;
}
