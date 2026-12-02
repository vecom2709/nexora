"use server";

import { redirect } from "next/navigation";
import { revalidateAdmin } from "@/components/admin/commerce/lib/revalidate";
import {
  discountFormSchema,
  exchangeRateFormSchema,
  PRICING_RULE_FIELDS,
  pricingDefaultsFormSchema,
  pricingRuleFormSchema,
  readForm,
  supplierTermsFormSchema,
  currencyField,
  uuidField,
} from "@/components/admin/products/form-parse";
import { INTELLIGENCE_ROUTES, permissionAction } from "@/components/admin/products/guard";
import type { ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import type { SessionUser } from "@/server/contracts";
import { enqueueJob } from "@/server/jobs";
import {
  createPricingRule,
  deletePricingRule,
  getPricingInputs,
  removeExchangeRate,
  setExchangeRate,
  setExpectedDiscountBp,
  setSupplierTerms,
  updatePricingRule,
} from "@/server/pricing";
import { getSettings, updateSettings } from "@/server/settings";

type Result<T = unknown> = ActionResult<T>;

async function audit(actor: SessionUser, action: string, entity: string, entityId: string | null, data: Record<string, unknown>): Promise<void> {
  await writeAudit({ action, entity, entityId, data, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
}

function revalidate(): void {
  revalidateAdmin(INTELLIGENCE_ROUTES.pricing, ADMIN_ROUTES.products);
}

/** Preisregel anlegen (ohne ruleId) oder aendern. */
export async function savePricingRuleAction(_previous: Result | null, formData: FormData): Promise<Result<{ id: string }>> {
  return permissionAction("products.write", async (actor) => {
    const rawId = readForm(formData, ["ruleId"]).ruleId;
    const input = pricingRuleFormSchema.parse(readForm(formData, PRICING_RULE_FIELDS));
    if (rawId === "") {
      const rule = await createPricingRule(input);
      await audit(actor, "pricing.rule_created", "pricing_rule", rule.id, { ...input });
      revalidate();
      redirect(`${INTELLIGENCE_ROUTES.pricing}?saved=created`);
    }
    const ruleId = uuidField.parse(rawId);
    const { before, after } = await updatePricingRule(ruleId, input);
    await audit(actor, "pricing.rule_updated", "pricing_rule", ruleId, { before: { ...before }, after: { ...input } });
    revalidate();
    return { id: after.id };
  });
}

export async function deletePricingRuleAction(_previous: Result | null, formData: FormData): Promise<Result<null>> {
  return permissionAction("products.write", async (actor) => {
    const ruleId = uuidField.parse(readForm(formData, ["ruleId"]).ruleId);
    const rule = await deletePricingRule(ruleId);
    await audit(actor, "pricing.rule_deleted", "pricing_rule", ruleId, { ...rule });
    revalidate();
    return null;
  });
}

/** Alle Preise im Hintergrund pruefen (Job pricing.reprice). */
export async function enqueueRepriceAction(): Promise<Result<null>> {
  return permissionAction("products.write", async (actor) => {
    const now = new Date();
    await enqueueJob("pricing.reprice", { reason: "manual" }, { dedupeKey: `pricing.reprice:manual:${now.toISOString().slice(0, 16)}` });
    await audit(actor, "pricing.reprice_requested", "pricing_rule", null, {});
    return null;
  });
}

export async function saveExchangeRateAction(_previous: Result | null, formData: FormData): Promise<Result<null>> {
  return permissionAction("products.write", async (actor) => {
    const input = exchangeRateFormSchema.parse(readForm(formData, ["currency", "rate", "note"]));
    const before = (await getPricingInputs()).exchangeRates[input.currency] ?? null;
    await setExchangeRate({ currency: input.currency, rateMicros: input.rate, note: input.note, actorId: actor.id });
    await audit(actor, "pricing.exchange_rate_set", "exchange_rate", input.currency, { before, rateMicros: input.rate, note: input.note });
    revalidate();
    return null;
  });
}

export async function removeExchangeRateAction(_previous: Result | null, formData: FormData): Promise<Result<null>> {
  return permissionAction("products.write", async (actor) => {
    const currency = currencyField.parse(readForm(formData, ["currency"]).currency);
    const before = (await getPricingInputs()).exchangeRates[currency] ?? null;
    await removeExchangeRate(currency);
    await audit(actor, "pricing.exchange_rate_removed", "exchange_rate", currency, { before });
    revalidate();
    return null;
  });
}

export async function saveSupplierTermsAction(_previous: Result | null, formData: FormData): Promise<Result<null>> {
  return permissionAction("suppliers.write", async (actor) => {
    const input = supplierTermsFormSchema.parse(readForm(formData, ["supplierId", "currency", "shipping", "fee"]));
    const before = (await getPricingInputs()).supplierTerms[input.supplierId] ?? null;
    await setSupplierTerms({ supplierId: input.supplierId, currency: input.currency, shippingCents: input.shipping, feeCents: input.fee });
    await audit(actor, "pricing.supplier_terms_set", "supplier", input.supplierId, { before, currency: input.currency, shippingCents: input.shipping, feeCents: input.fee });
    revalidate();
    return null;
  });
}

export async function saveDiscountAction(_previous: Result | null, formData: FormData): Promise<Result<null>> {
  return permissionAction("products.write", async (actor) => {
    const { discount } = discountFormSchema.parse(readForm(formData, ["discount"]));
    const before = (await getPricingInputs()).expectedDiscountBp;
    await setExpectedDiscountBp(discount);
    await audit(actor, "pricing.expected_discount_set", "pricing_rule", null, { from: before, to: discount });
    revalidate();
    return null;
  });
}

/** Standardwerte ohne Regel (settings.pricing) - Berechtigung settings.write. */
export async function savePricingDefaultsAction(_previous: Result | null, formData: FormData): Promise<Result<null>> {
  return permissionAction("settings.write", async (actor) => {
    const input = pricingDefaultsFormSchema.parse(readForm(formData, ["minProfit", "minMargin", "blockNegative"]));
    const before = (await getSettings()).pricing;
    const next = { defaultMinProfitCents: input.minProfit, defaultMinMarginBp: input.minMargin, blockNegativeMargin: input.blockNegative };
    await updateSettings({ pricing: next });
    await audit(actor, "settings.pricing_updated", "settings", "pricing", { before, after: next });
    revalidate();
    return null;
  });
}
