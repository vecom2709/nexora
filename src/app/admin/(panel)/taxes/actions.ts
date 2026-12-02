"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseAmountToCents, parsePercentToBp, formChecked, formText } from "@/components/admin/finance/inputs";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { requirePermission } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { DomainError } from "@/server/contracts";
import {
  approveF24,
  generateDeadlines,
  markF24PaidExternally,
  prepareF24,
  setInpsParameters,
  setIrpefParameters,
  updateDeadlineStatus,
  updateTaxCenterGeneral,
} from "@/server/tax-center";

/**
 * Server Actions des Steuerzentrums. Vorbereiten und Parameter: tax.prepare; Freigabe eines F24: nur Rolle owner.
 * Es wird nie gezahlt oder uebermittelt.
 */

const TAXES = "/admin/taxes";

function revalidateTaxes(): void {
  revalidatePath(TAXES, "layout");
}

async function actorRef() {
  const actor = await requirePermission("tax.prepare");
  return { actor, ref: { id: actor.id, email: actor.email, ip: await currentIpOrNull() } };
}

export async function prepareF24Action(_prev: ActionResult<{ draftId: string }> | null, formData: FormData): Promise<ActionResult<{ draftId: string }>> {
  return runAction(async () => {
    const { actor } = await actorRef();
    const period = z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .parse(formText(formData, "period"));
    const result = await prepareF24(period, actor.id);
    revalidateTaxes();
    return { draftId: result.draftId };
  });
}

export async function approveF24Action(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const actor = await requirePermission("tax.read");
    if (actor.role !== "owner") throw new DomainError("forbidden", "Nur der Eigentuemer darf F24-Entwuerfe freigeben", { reason: "owner_only" });
    const draftId = z.uuid().parse(formText(formData, "draftId"));
    await approveF24(draftId, { id: actor.id, email: actor.email, ip: await currentIpOrNull() });
    revalidateTaxes();
  });
}

export async function markF24PaidAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { ref } = await actorRef();
    const data = z
      .object({ draftId: z.uuid(), paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note: z.string().trim().max(500) })
      .parse({ draftId: formText(formData, "draftId"), paidAt: formText(formData, "paidAt"), note: formText(formData, "note") });
    await markF24PaidExternally(data.draftId, { paidAt: data.paidAt, note: data.note || undefined }, ref);
    revalidateTaxes();
  });
}

export async function updateDeadlineAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { ref } = await actorRef();
    const data = z
      .object({ id: z.uuid(), status: z.enum(["open", "prepared", "paid", "skipped"]), notes: z.string().trim().max(1000) })
      .parse({ id: formText(formData, "id"), status: formText(formData, "status"), notes: formText(formData, "notes") });
    await updateDeadlineStatus({ id: data.id, status: data.status, notes: data.notes || null }, ref);
    revalidateTaxes();
  });
}

export async function generateDeadlinesAction(_prev: ActionResult<{ created: number }> | null, formData: FormData): Promise<ActionResult<{ created: number }>> {
  return runAction(async () => {
    const { actor, ref } = await actorRef();
    const year = z.coerce.number().int().min(2000).max(2200).parse(formText(formData, "year"));
    const result = await generateDeadlines(year);
    await writeAudit({ action: "tax.deadlines.generated", entity: "tax_deadline", data: { year, created: result.created }, actorId: actor.id, actorEmail: actor.email, ip: ref.ip });
    revalidateTaxes();
    return { created: result.created };
  });
}

export async function saveTaxGeneralAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, ref } = await actorRef();
    const periodicity = z.enum(["", "monthly", "quarterly"]).parse(formText(formData, "ivaPeriodicity"));
    const patch = {
      ivaPeriodicity: periodicity === "" ? null : periodicity,
      crossBorderReporting: formChecked(formData, "crossBorderReporting"),
      inpsReduction35: formChecked(formData, "inpsReduction35"),
    };
    await updateTaxCenterGeneral(patch);
    await writeAudit({ action: "tax.settings.updated", entity: "tax_center", entityId: "general", data: patch, actorId: actor.id, actorEmail: actor.email, ip: ref.ip });
    revalidateTaxes();
  });
}

const euro = (optional: boolean) =>
  z.string().transform((value, ctx) => {
    if (value.trim() === "" && optional) return null;
    const cents = parseAmountToCents(value);
    if (cents === null) {
      ctx.addIssue({ code: "custom", message: "invalid_amount" });
      return z.NEVER;
    }
    return cents;
  });

export async function saveInpsAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, ref } = await actorRef();
    const data = z
      .object({
        year: z.coerce.number().int().min(2000).max(2200),
        minimumIncomeCents: euro(false),
        fixedContributionCents: euro(false),
        rateBp: z.string().transform((value, ctx) => {
          const bp = parsePercentToBp(value);
          if (bp === null) {
            ctx.addIssue({ code: "custom", message: "invalid_rate" });
            return z.NEVER;
          }
          return bp;
        }),
        maxIncomeCents: euro(true),
        source: z.string().trim().min(3).max(300),
      })
      .parse({
        year: formText(formData, "year"),
        minimumIncomeCents: formText(formData, "minimumIncome"),
        fixedContributionCents: formText(formData, "fixed"),
        rateBp: formText(formData, "rate"),
        maxIncomeCents: formText(formData, "maxIncome"),
        source: formText(formData, "source"),
      });
    const { year, ...params } = data;
    await setInpsParameters(year, { ...params, minimumIncomeCents: params.minimumIncomeCents ?? 0, fixedContributionCents: params.fixedContributionCents ?? 0 });
    await writeAudit({ action: "tax.settings.inps_updated", entity: "tax_center", entityId: `inps:${year}`, data, actorId: actor.id, actorEmail: actor.email, ip: ref.ip });
    revalidateTaxes();
  });
}

export async function removeInpsAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, ref } = await actorRef();
    const year = z.coerce.number().int().min(2000).max(2200).parse(formText(formData, "year"));
    await setInpsParameters(year, null);
    await writeAudit({ action: "tax.settings.inps_removed", entity: "tax_center", entityId: `inps:${year}`, actorId: actor.id, actorEmail: actor.email, ip: ref.ip });
    revalidateTaxes();
  });
}

/** Stufen aus Textzeilen "Obergrenze;Satz" (letzte Zeile ";Satz"). */
function parseBrackets(text: string): { upToCents: number | null; rateBp: number }[] | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0 || lines.length > 10) return null;
  const out: { upToCents: number | null; rateBp: number }[] = [];
  for (const line of lines) {
    const [limit = "", rate = ""] = line.split(";").map((p) => p.trim());
    const rateBp = parsePercentToBp(rate);
    if (rateBp === null) return null;
    if (limit === "") out.push({ upToCents: null, rateBp });
    else {
      const cents = parseAmountToCents(limit);
      if (cents === null || cents <= 0) return null;
      out.push({ upToCents: cents, rateBp });
    }
  }
  return out;
}

export async function saveIrpefAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, ref } = await actorRef();
    const data = z
      .object({
        year: z.coerce.number().int().min(2000).max(2200),
        brackets: z.string().transform((value, ctx) => {
          const parsed = parseBrackets(value);
          if (!parsed) {
            ctx.addIssue({ code: "custom", message: "invalid_brackets" });
            return z.NEVER;
          }
          return parsed;
        }),
        source: z.string().trim().min(3).max(300),
      })
      .parse({ year: formText(formData, "year"), brackets: formText(formData, "brackets"), source: formText(formData, "source") });
    await setIrpefParameters(data.year, { brackets: data.brackets, source: data.source });
    await writeAudit({ action: "tax.settings.irpef_updated", entity: "tax_center", entityId: `irpef:${data.year}`, data, actorId: actor.id, actorEmail: actor.email, ip: ref.ip });
    revalidateTaxes();
  });
}
