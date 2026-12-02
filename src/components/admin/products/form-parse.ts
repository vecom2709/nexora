/**
 * Formularschemata der Produktintelligenz (Preisregeln, Kurse, Lieferantenkonditionen, GPSR, Finder).
 * Rein und zweisprachig: Feldfehler tragen als Meldung einen Schluessel aus products.fieldErrors
 * ("required", "money", "percent", ...), den die Oberflaeche in der Verwaltungssprache anzeigt.
 */
import { z } from "zod";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { parseMoneyInput, parsePercentToBp } from "@/components/admin/commerce/lib/forms";

export const FIELD_ERROR_KEYS = ["required", "money", "percent", "integer", "url", "tooLong", "invalid", "currency", "rate"] as const;
export type FieldErrorKey = (typeof FIELD_ERROR_KEYS)[number];

const text = z.string().trim();

/** Geldbetrag in EUR -> Cent; leer = null ("nicht gepflegt"). */
export const optionalMoney = text.transform((value, ctx): number | null => {
  if (value === "") return null;
  const cents = parseMoneyInput(value);
  if (cents === null) {
    ctx.addIssue({ code: "custom", message: "money" });
    return z.NEVER;
  }
  return cents;
});

/** Prozent -> Basispunkte; leer = null. */
export const optionalPercent = text.transform((value, ctx): number | null => {
  if (value === "") return null;
  const bp = parsePercentToBp(value);
  if (bp === null) {
    ctx.addIssue({ code: "custom", message: "percent" });
    return z.NEVER;
  }
  return bp;
});

export const intIn = (min: number, max: number, fallback: number) =>
  text.transform((value, ctx): number => {
    if (value === "") return fallback;
    if (!/^-?\d{1,6}$/.test(value) || Number(value) < min || Number(value) > max) {
      ctx.addIssue({ code: "custom", message: "integer" });
      return z.NEVER;
    }
    return Number(value);
  });

export const optionalLimitedText = (max: number) =>
  text.max(max, "tooLong").transform((value) => (value === "" ? null : value));

export const requiredLimitedText = (min: number, max: number) => text.min(min, "required").max(max, "tooLong");

export const checkbox = z.string().transform((v) => v === "on" || v === "true" || v === "1");

export const uuidField = z.uuid("invalid");
export const optionalUuid = text.transform((value, ctx): string | null => {
  if (value === "") return null;
  if (!z.uuid().safeParse(value).success) {
    ctx.addIssue({ code: "custom", message: "invalid" });
    return z.NEVER;
  }
  return value;
});

export const currencyField = text.toUpperCase().regex(/^[A-Z]{3}$/, "currency");

/* ------------------------------------------------------------------ */
/* Preisregel                                                          */
/* ------------------------------------------------------------------ */

export const PRICING_RULE_FIELDS = [
  "name",
  "scope",
  "categoryId",
  "priority",
  "targetMargin",
  "minProfit",
  "minMargin",
  "maxPrice",
  "rounding",
  "paymentFeeBp",
  "paymentFeeFixed",
  "returnRate",
  "adCost",
  "otherCost",
  "autoAdjust",
  "autoDeactivate",
  "active",
  "notes",
] as const;

export const pricingRuleFormSchema = z
  .object({
    name: optionalLimitedText(120),
    scope: z.enum(["global", "category"], "invalid"),
    categoryId: optionalUuid,
    priority: intIn(-1000, 1000, 0),
    targetMargin: optionalPercent,
    minProfit: optionalMoney,
    minMargin: optionalPercent,
    maxPrice: optionalMoney,
    rounding: z.enum(["none", "x90", "x99", "x00"], "invalid"),
    paymentFeeBp: optionalPercent,
    paymentFeeFixed: optionalMoney,
    returnRate: optionalPercent,
    adCost: optionalPercent,
    otherCost: optionalPercent,
    autoAdjust: checkbox,
    autoDeactivate: checkbox,
    active: checkbox,
    notes: optionalLimitedText(2000),
  })
  .superRefine((data, ctx) => {
    if (data.scope === "category" && data.categoryId === null) ctx.addIssue({ code: "custom", path: ["categoryId"], message: "required" });
    if (data.maxPrice === 0) ctx.addIssue({ code: "custom", path: ["maxPrice"], message: "money" });
  })
  .transform((data) => ({
    name: data.name,
    scope: data.scope,
    categoryId: data.scope === "category" ? data.categoryId : null,
    priority: data.priority,
    targetMarginBp: data.targetMargin,
    minProfitCents: data.minProfit,
    minMarginBp: data.minMargin,
    maxPriceCents: data.maxPrice,
    rounding: data.rounding,
    paymentFeeBp: data.paymentFeeBp,
    paymentFeeFixedCents: data.paymentFeeFixed,
    returnRateBp: data.returnRate,
    adCostBp: data.adCost,
    otherCostBp: data.otherCost,
    autoAdjust: data.autoAdjust,
    autoDeactivate: data.autoDeactivate,
    active: data.active,
    notes: data.notes,
  }));

/* ------------------------------------------------------------------ */
/* Kurse, Konditionen, Standardwerte                                   */
/* ------------------------------------------------------------------ */

/** "0,9234" -> 923400 (EUR je Einheit in Millionsteln). */
export function parseRateInput(raw: string): number | null {
  const s = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d{1,4}(\.\d{1,6})?$/.test(s)) return null;
  const [whole = "0", frac = ""] = s.split(".");
  const micros = Number(whole) * 1_000_000 + Number(frac.padEnd(6, "0"));
  return Number.isSafeInteger(micros) && micros > 0 ? micros : null;
}

export const exchangeRateFormSchema = z.object({
  currency: currencyField.refine((c) => c !== "EUR", "currency"),
  rate: text.transform((value, ctx): number => {
    const micros = parseRateInput(value);
    if (micros === null) {
      ctx.addIssue({ code: "custom", message: "rate" });
      return z.NEVER;
    }
    return micros;
  }),
  note: requiredLimitedText(3, 300),
});

export const supplierTermsFormSchema = z.object({
  supplierId: uuidField,
  currency: currencyField,
  shipping: optionalMoney,
  fee: optionalMoney,
});

export const pricingDefaultsFormSchema = z.object({
  minProfit: optionalMoney,
  minMargin: optionalPercent,
  blockNegative: checkbox,
});

export const discountFormSchema = z.object({ discount: optionalPercent });

/* ------------------------------------------------------------------ */
/* GPSR / Produkt                                                      */
/* ------------------------------------------------------------------ */

export const GPSR_FIELDS = [
  "manufacturerName",
  "manufacturerAddress",
  "manufacturerEmail",
  "euResponsibleName",
  "euResponsibleAddress",
  "euResponsibleEmail",
  "ceMarking",
  "safetyDocUrl",
] as const;

const httpsOrEmpty = text.max(2048, "tooLong").transform((value, ctx): string | null => {
  if (value === "") return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.hostname) return value;
  } catch {
    // unten gemeldet
  }
  ctx.addIssue({ code: "custom", message: "url" });
  return z.NEVER;
});

export const gpsrFormSchema = z.object({
  manufacturerName: optionalLimitedText(200),
  manufacturerAddress: optionalLimitedText(1000),
  manufacturerEmail: optionalLimitedText(254),
  euResponsibleName: optionalLimitedText(200),
  euResponsibleAddress: optionalLimitedText(1000),
  euResponsibleEmail: optionalLimitedText(254),
  ceMarking: z.enum(["", "yes", "no"], "invalid").transform((v) => (v === "yes" ? true : v === "no" ? false : null)),
  safetyDocUrl: httpsOrEmpty,
});

export const safetyTextFormSchema = z.object({
  locale: z.enum(SUPPORTED_LOCALES, "invalid"),
  safetyWarnings: optionalLimitedText(10_000),
  careInstructions: optionalLimitedText(10_000),
});

export const imageRightsFormSchema = z.object({ imageRights: z.enum(["unknown", "supplier_licensed", "own"], "invalid") });

export const approveFormSchema = z.object({ productId: uuidField, note: optionalLimitedText(1000) });
export const rejectFormSchema = z.object({ productId: uuidField, reason: requiredLimitedText(3, 1000) });

export const seoApplyFormSchema = z.object({ productId: uuidField, locale: z.enum(SUPPORTED_LOCALES, "invalid") });
export const applyPriceFormSchema = z.object({ productId: uuidField, variantId: uuidField });

/* ------------------------------------------------------------------ */
/* Finder                                                              */
/* ------------------------------------------------------------------ */

export const importCandidateFormSchema = z.object({ candidateId: uuidField, categoryId: optionalUuid });
export const candidateStatusFormSchema = z.object({ candidateId: uuidField, status: z.enum(["new", "shortlisted", "rejected"], "invalid") });

/** Werte eines Formulars als Zeichenketten (fehlende Felder = ""). */
export function readForm<K extends string>(formData: FormData, keys: readonly K[]): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const key of keys) {
    const value = formData.get(key);
    out[key] = typeof value === "string" ? value : "";
  }
  return out;
}
