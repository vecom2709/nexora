import { z } from "zod";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { parseDecimalToCents } from "@/lib/money";

/**
 * Formularwerte der Marketing-Verwaltung -> validierte Eingaben (rein, ohne Server-Abhaengigkeiten).
 * Fehler werfen ZodError mit Feldpfad; runAction macht daraus fieldErrors.
 */

export const CAMPAIGN_CHANNEL_VALUES = ["email", "google", "meta", "tiktok", "pinterest", "other"] as const;
export const CAMPAIGN_STATUS_VALUES = ["draft", "scheduled", "active", "ended"] as const;
export const CONTENT_PLATFORM_VALUES = ["instagram", "facebook", "tiktok"] as const;

export function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

export function checked(formData: FormData, name: string): boolean {
  const value = formData.get(name);
  return value === "on" || value === "true" || value === "1";
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date_invalid");

/** Betrag in Euro ("1.234,50" oder "1234.50") -> Cent; leer = null. */
const moneyField = z
  .string()
  .transform((value, ctx) => {
    if (value === "") return null;
    try {
      const cents = parseDecimalToCents(value);
      if (cents < 0) throw new Error("negative");
      return cents;
    } catch {
      ctx.addIssue({ code: "custom", message: "amount_invalid" });
      return z.NEVER;
    }
  })
  .pipe(z.number().int().min(0).max(100_000_000).nullable());

const campaignFormSchema = z
  .object({
    name: z.string().min(1, "required").max(120),
    channel: z.enum(CAMPAIGN_CHANNEL_VALUES),
    status: z.enum(CAMPAIGN_STATUS_VALUES),
    discountCodeId: z.union([z.literal(""), z.uuid()]).transform((v) => (v === "" ? null : v)),
    startsAt: z.union([z.literal(""), isoDate]).transform((v) => (v === "" ? null : new Date(`${v}T00:00:00.000Z`))),
    endsAt: z.union([z.literal(""), isoDate]).transform((v) => (v === "" ? null : new Date(`${v}T23:59:59.999Z`))),
    budget: moneyField,
    notes: z
      .string()
      .max(2000)
      .transform((v) => (v === "" ? null : v)),
  })
  .refine((v) => !v.startsAt || !v.endsAt || v.endsAt.getTime() >= v.startsAt.getTime(), { path: ["endsAt"], message: "end_before_start" });

export type CampaignFormValues = {
  name: string;
  channel: (typeof CAMPAIGN_CHANNEL_VALUES)[number];
  status: (typeof CAMPAIGN_STATUS_VALUES)[number];
  discountCodeId: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  budgetCents: number | null;
  notes: string | null;
};

export function parseCampaignForm(formData: FormData): CampaignFormValues {
  const data = campaignFormSchema.parse({
    name: text(formData, "name"),
    channel: text(formData, "channel"),
    status: text(formData, "status"),
    discountCodeId: text(formData, "discountCodeId"),
    startsAt: text(formData, "startsAt"),
    endsAt: text(formData, "endsAt"),
    budget: text(formData, "budget"),
    notes: text(formData, "notes"),
  });
  const { budget, ...rest } = data;
  return { ...rest, budgetCents: budget };
}

const abandonedCartSchema = z.object({
  enabled: z.boolean(),
  delayMinutes: z.coerce.number().int().min(30).max(10_080),
});

export function parseAbandonedCartForm(formData: FormData): { abandonedCartEnabled: boolean; abandonedCartDelayMinutes: number } {
  const data = abandonedCartSchema.parse({ enabled: checked(formData, "enabled"), delayMinutes: text(formData, "delayMinutes") });
  return { abandonedCartEnabled: data.enabled, abandonedCartDelayMinutes: data.delayMinutes };
}

/** Telegram-Chat-ID: numerisch (auch negativ fuer Gruppen) oder @kanalname. */
export const TELEGRAM_CHAT_ID = /^(?:-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;

const notificationSchema = z.object({
  telegramEnabled: z.boolean(),
  telegramChatId: z.union([z.literal(""), z.string().regex(TELEGRAM_CHAT_ID, "chat_id_invalid")]),
  emailAdmin: z.union([z.literal(""), z.string().email("email_invalid").max(254)]),
});

export function parseNotificationForm(formData: FormData): { telegramEnabled: boolean; telegramChatId: string; emailAdmin: string } {
  return notificationSchema.parse({
    telegramEnabled: checked(formData, "telegramEnabled"),
    telegramChatId: text(formData, "telegramChatId"),
    emailAdmin: text(formData, "emailAdmin").toLowerCase(),
  });
}

const generateSchema = z.object({
  productId: z.uuid("required"),
  locale: z.enum(SUPPORTED_LOCALES),
  platforms: z.array(z.enum(CONTENT_PLATFORM_VALUES)).min(1, "platform_required"),
  campaignId: z.union([z.literal(""), z.uuid()]).transform((v) => (v === "" ? null : v)),
});

export function parseGenerateForm(formData: FormData): z.infer<typeof generateSchema> {
  return generateSchema.parse({
    productId: text(formData, "productId"),
    locale: text(formData, "locale"),
    platforms: formData.getAll("platforms").filter((v): v is string => typeof v === "string"),
    campaignId: text(formData, "campaignId"),
  });
}

const draftSchema = z.object({
  id: z.uuid(),
  title: z
    .string()
    .max(200)
    .transform((v) => (v === "" ? null : v)),
  body: z.string().min(1, "required").max(5000),
});

export function parseDraftForm(formData: FormData): z.infer<typeof draftSchema> {
  return draftSchema.parse({ id: text(formData, "id"), title: text(formData, "title"), body: text(formData, "body") });
}

export function parseId(formData: FormData): string {
  return z.uuid().parse(text(formData, "id"));
}

/** Datumswert fuer <input type="date"> (UTC). */
export function dateInputValue(date: Date | null): string {
  return date ? date.toISOString().slice(0, 10) : "";
}

/** Cent -> Eingabewert "1234,50" (ohne Tausendertrennzeichen). */
export function moneyInputValue(cents: number | null): string {
  if (cents === null) return "";
  return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`;
}
