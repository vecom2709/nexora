/**
 * Eingabeschemas der neuen Einstellungsreiter (Control, Preise, Ruecklagen, Benachrichtigungen, Marketing,
 * Compliance) und des Installation Centers. Rein (ohne Server-Abhaengigkeiten) und getestet.
 * Fehlermeldungen sind Schluessel im Namensraum "ops" (validation.*).
 */
import { z } from "zod";
import { V, bpField, centsField, formChecked, formText, intField, optionalBpField, optionalCentsField, optionalEmailField, textField } from "@/components/admin/ops/system/form-input";
import { isValidIban } from "@/server/ops/setup-evaluate";

export const CONTROL_MODES = ["manual", "semi", "autopilot"] as const;

export const controlSettingsSchema = z
  .object({
    mode: z.enum(CONTROL_MODES, V.choice),
    limits: z.object({
      dailySpendCents: centsField,
      monthlySpendCents: centsField,
      maxPurchaseOrderCents: centsField,
      minLiquidityReserveCents: centsField,
    }),
    requireApproval: z.object({ newProducts: z.boolean(), purchaseOrdersAboveCents: centsField }),
    confirmAutopilot: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.mode === "autopilot" && !value.confirmAutopilot) {
      ctx.addIssue({ code: "custom", path: ["confirmAutopilot"], message: "validation.confirmAutopilot" });
    }
    if (value.limits.dailySpendCents > 0 && value.limits.monthlySpendCents > 0 && value.limits.dailySpendCents > value.limits.monthlySpendCents) {
      ctx.addIssue({ code: "custom", path: ["limits.dailySpendCents"], message: "validation.dailyAboveMonthly" });
    }
  })
  .transform(({ confirmAutopilot: _confirm, ...rest }) => rest);

export function readControlForm(formData: FormData) {
  return {
    mode: formText(formData, "mode"),
    limits: {
      dailySpendCents: formText(formData, "limits.dailySpendCents"),
      monthlySpendCents: formText(formData, "limits.monthlySpendCents"),
      maxPurchaseOrderCents: formText(formData, "limits.maxPurchaseOrderCents"),
      minLiquidityReserveCents: formText(formData, "limits.minLiquidityReserveCents"),
    },
    requireApproval: {
      newProducts: formChecked(formData, "requireApproval.newProducts"),
      purchaseOrdersAboveCents: formText(formData, "requireApproval.purchaseOrdersAboveCents"),
    },
    confirmAutopilot: formChecked(formData, "confirmAutopilot"),
  };
}

export const killSwitchSchema = z.object({ purchaseOrders: z.boolean(), sales: z.boolean(), adSpend: z.boolean() });

export function readKillSwitchForm(formData: FormData) {
  return {
    purchaseOrders: formChecked(formData, "purchaseOrders"),
    sales: formChecked(formData, "sales"),
    adSpend: formChecked(formData, "adSpend"),
  };
}

export const pricingSettingsSchema = z.object({
  defaultMinProfitCents: optionalCentsField,
  defaultMinMarginBp: optionalBpField,
  blockNegativeMargin: z.boolean(),
});

export function readPricingForm(formData: FormData) {
  return {
    defaultMinProfitCents: formText(formData, "defaultMinProfitCents"),
    defaultMinMarginBp: formText(formData, "defaultMinMarginBp"),
    blockNegativeMargin: formChecked(formData, "blockNegativeMargin"),
  };
}

export const reservesSettingsSchema = z.object({
  taxReserveBp: bpField,
  socialReserveBp: bpField,
  refundReserveBp: bpField,
  chargebackReserveBp: bpField,
  fixedCostsMonthlyCents: centsField,
});

export function readReservesForm(formData: FormData) {
  return {
    taxReserveBp: formText(formData, "taxReserveBp"),
    socialReserveBp: formText(formData, "socialReserveBp"),
    refundReserveBp: formText(formData, "refundReserveBp"),
    chargebackReserveBp: formText(formData, "chargebackReserveBp"),
    fixedCostsMonthlyCents: formText(formData, "fixedCostsMonthlyCents"),
  };
}

/** Telegram-Chat-ID: Zahl (auch negativ fuer Gruppen) oder @kanalname. */
const TELEGRAM_CHAT_RE = /^(?:-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;

export const notificationSettingsSchema = z
  .object({
    telegramEnabled: z.boolean(),
    telegramChatId: z.string().trim().max(64, V.tooLong),
    emailAdmin: optionalEmailField,
  })
  .superRefine((value, ctx) => {
    if (value.telegramChatId !== "" && !TELEGRAM_CHAT_RE.test(value.telegramChatId)) {
      ctx.addIssue({ code: "custom", path: ["telegramChatId"], message: "validation.telegramChat" });
    }
    if (value.telegramEnabled && value.telegramChatId === "") {
      ctx.addIssue({ code: "custom", path: ["telegramChatId"], message: "validation.telegramChatRequired" });
    }
  });

export function readNotificationForm(formData: FormData) {
  return {
    telegramEnabled: formChecked(formData, "telegramEnabled"),
    telegramChatId: formText(formData, "telegramChatId"),
    emailAdmin: formText(formData, "emailAdmin"),
  };
}

export const marketingSettingsSchema = z.object({
  abandonedCartEnabled: z.boolean(),
  abandonedCartDelayMinutes: intField(30, 10_080),
});

export function readMarketingForm(formData: FormData) {
  return {
    abandonedCartEnabled: formChecked(formData, "abandonedCartEnabled"),
    abandonedCartDelayMinutes: formText(formData, "abandonedCartDelayMinutes"),
  };
}

export const complianceSettingsSchema = z
  .object({ blockWithoutGpsr: z.boolean(), confirmDisable: z.boolean() })
  .superRefine((value, ctx) => {
    if (!value.blockWithoutGpsr && !value.confirmDisable) {
      ctx.addIssue({ code: "custom", path: ["confirmDisable"], message: "validation.confirmGpsr" });
    }
  });

export function readComplianceForm(formData: FormData) {
  return { blockWithoutGpsr: formChecked(formData, "blockWithoutGpsr"), confirmDisable: formChecked(formData, "confirmDisable") };
}

/* ------------------------------------------------------------------ */
/* Installation Center                                                 */
/* ------------------------------------------------------------------ */

export const setupCompanySchema = z.object({
  legalName: textField(200, { required: true }),
  vatNumber: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, "").replace(/^IT/i, ""))
    .refine((v) => /^\d{11}$/.test(v), "validation.vatNumber"),
  codiceFiscale: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, "").toUpperCase())
    .refine((v) => /^(?:[A-Z0-9]{16}|\d{11})$/.test(v), "validation.codiceFiscale"),
  line1: textField(200, { required: true }),
  postalCode: z.string().trim().regex(/^\d{5}$/, "validation.postalCode"),
  city: textField(100, { required: true }),
  province: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => /^[A-Z]{2}$/.test(v), "validation.province"),
  email: optionalEmailField.refine((v) => v !== "", V.required),
  pec: optionalEmailField,
  phone: textField(40),
  reaNumber: textField(40),
});

export function readSetupCompanyForm(formData: FormData) {
  return {
    legalName: formText(formData, "legalName"),
    vatNumber: formText(formData, "vatNumber"),
    codiceFiscale: formText(formData, "codiceFiscale"),
    line1: formText(formData, "line1"),
    postalCode: formText(formData, "postalCode"),
    city: formText(formData, "city"),
    province: formText(formData, "province"),
    email: formText(formData, "email"),
    pec: formText(formData, "pec"),
    phone: formText(formData, "phone"),
    reaNumber: formText(formData, "reaNumber"),
  };
}

export const setupBankSchema = z.object({
  iban: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, "").toUpperCase())
    .refine((v) => v === "" || isValidIban(v), V.iban),
});

export const setupSupportSchema = z.object({ supportEmail: optionalEmailField.refine((v) => v !== "", V.required) });

/** Geaenderte Felder (flach, mit Punkt-Pfad) fuer das Audit-Protokoll. */
export function diffSettings(before: Record<string, unknown>, after: Record<string, unknown>, prefix = ""): { changed: string[]; before: Record<string, unknown>; after: Record<string, unknown> } {
  const out = { changed: [] as string[], before: {} as Record<string, unknown>, after: {} as Record<string, unknown> };
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const key of keys) {
    const path = prefix ? `${prefix}.${key}` : key;
    const a = before?.[key];
    const b = after?.[key];
    if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
      const nested = diffSettings(a as Record<string, unknown>, b as Record<string, unknown>, path);
      out.changed.push(...nested.changed);
      Object.assign(out.before, nested.before);
      Object.assign(out.after, nested.after);
    } else if (JSON.stringify(a) !== JSON.stringify(b)) {
      out.changed.push(path);
      out.before[path] = a ?? null;
      out.after[path] = b ?? null;
    }
  }
  return out;
}
