/**
 * Formularschemata der Verwaltung (Handel): wandeln die Zeichenketten eines Formulars in die Eingaben der
 * Fachmodule um - Geld als Dezimalzahl -> Integer-Cent, Prozent -> Basispunkte, Ortszeit -> Zeitpunkt.
 * Reine Funktionen ohne Serverabhaengigkeit (in Tests und Server Actions verwendbar).
 */
import { z } from "zod";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { isMediaUrl } from "@/lib/media";
import { parseDecimalToCents } from "@/lib/money";
import { zonedDateTimeToUtc } from "./dates";

/* ------------------------------------------------------------------ */
/* Umrechnungen                                                        */
/* ------------------------------------------------------------------ */

export const MAX_MONEY_CENTS = 100_000_000;

/**
 * "12,50" | "12.50" | "1.234,56" | "12" -> Cent; null bei ungueltiger oder mehrdeutiger Eingabe.
 * Hoechstens zwei Nachkommastellen; "1.234" (Tausenderpunkt ohne Komma) wird als mehrdeutig abgelehnt.
 */
export function parseMoneyInput(raw: string): number | null {
  const s = raw.replace(/[\s €]/g, "");
  const plain = /^\d{1,9}(?:[.,]\d{1,2})?$/.test(s);
  const grouped = /^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(s);
  if (!plain && !grouped) return null;
  try {
    const cents = parseDecimalToCents(s);
    return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
  } catch {
    return null;
  }
}

/** Cent -> Eingabewert mit Komma, z. B. 1250 -> "12,50". */
export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}

/** "12,5" | "12.5 %" | "100" -> Basispunkte (1250); null bei ungueltiger Eingabe oder mehr als 100 %. */
export function parsePercentToBp(raw: string): number | null {
  const s = raw.replace(/[\s %]/g, "");
  if (!/^\d{1,3}(?:[.,]\d{1,2})?$/.test(s)) return null;
  const bp = Math.round(Number(s.replace(",", ".")) * 100);
  return bp >= 0 && bp <= 10000 ? bp : null;
}

/** Basispunkte -> Eingabewert, z. B. 1250 -> "12,5", 1000 -> "10". */
export function bpToPercentInput(bp: number | null | undefined): string {
  if (bp === null || bp === undefined) return "";
  const whole = Math.floor(bp / 100);
  const fraction = String(bp % 100).padStart(2, "0").replace(/0+$/, "");
  return fraction ? `${whole},${fraction}` : String(whole);
}

/** Basispunkte -> Anzeige, z. B. 1250 -> "12,5 %". */
export function formatBp(bp: number | null | undefined): string {
  if (bp === null || bp === undefined) return "–";
  return `${bp < 0 ? "-" : ""}${bpToPercentInput(Math.abs(bp))} %`;
}

/** Varianten-Optionen: eine Option je Zeile, "Name: Wert" (auch "Name=Wert"). */
export function parseOptionsText(text: string): { options: Record<string, string> } | { error: string } {
  const options: Record<string, string> = {};
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length > 10) return { error: "Höchstens 10 Optionen je Variante." };
  for (const line of lines) {
    const index = line.search(/[:=]/);
    if (index <= 0) return { error: `Zeile „${line}“: Format „Name: Wert“ erwartet.` };
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim();
    if (key.length === 0 || key.length > 50) return { error: `Zeile „${line}“: Name fehlt oder ist länger als 50 Zeichen.` };
    if (value.length === 0 || value.length > 100) return { error: `Zeile „${line}“: Wert fehlt oder ist länger als 100 Zeichen.` };
    if (key in options) return { error: `Option „${key}“ ist mehrfach angegeben.` };
    options[key] = value;
  }
  return { options };
}

export function optionsToText(options: Record<string, string>): string {
  return Object.entries(options)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");
}

/** Wie im Katalogmodul: nur https, keine Zugangsdaten in der Adresse. */
export function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.length > 0 && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Feldbausteine                                                       */
/* ------------------------------------------------------------------ */

const REQUIRED = "Pflichtfeld.";
const MONEY_HINT = "Betrag als Dezimalzahl eingeben, z. B. 12,50.";

function moneyOf(value: string, ctx: z.RefinementCtx, min: number): number | typeof z.NEVER {
  const cents = parseMoneyInput(value);
  if (cents === null) {
    ctx.addIssue({ code: "custom", message: MONEY_HINT });
    return z.NEVER;
  }
  if (cents < min) {
    ctx.addIssue({ code: "custom", message: `Mindestens ${centsToInput(min)} €.` });
    return z.NEVER;
  }
  if (cents > MAX_MONEY_CENTS) {
    ctx.addIssue({ code: "custom", message: `Höchstens ${centsToInput(MAX_MONEY_CENTS)} €.` });
    return z.NEVER;
  }
  return cents;
}

/** Pflicht-Geldbetrag als Dezimalzahl -> Cent. */
export const moneyField = (opts: { min?: number } = {}) =>
  z
    .string()
    .trim()
    .transform((value, ctx): number => {
      if (value === "") {
        ctx.addIssue({ code: "custom", message: REQUIRED });
        return z.NEVER;
      }
      return moneyOf(value, ctx, opts.min ?? 0);
    });

/** Freiwilliger Geldbetrag: leer -> null. */
export const optionalMoneyField = (opts: { min?: number } = {}) =>
  z
    .string()
    .trim()
    .transform((value, ctx): number | null => (value === "" ? null : moneyOf(value, ctx, opts.min ?? 0)));

function intOf(value: string, ctx: z.RefinementCtx, min: number, max: number): number | typeof z.NEVER {
  if (!/^\d{1,9}$/.test(value)) {
    ctx.addIssue({ code: "custom", message: "Ganze Zahl ohne Nachkommastellen eingeben." });
    return z.NEVER;
  }
  const n = Number(value);
  if (n < min || n > max) {
    ctx.addIssue({ code: "custom", message: `Wert zwischen ${min} und ${max} eingeben.` });
    return z.NEVER;
  }
  return n;
}

/** Pflicht-Ganzzahl; `fallback` gilt fuer ein leeres Feld. */
export const intField = (opts: { min?: number; max?: number; fallback?: number } = {}) =>
  z
    .string()
    .trim()
    .transform((value, ctx): number => {
      if (value === "") {
        if (opts.fallback !== undefined) return opts.fallback;
        ctx.addIssue({ code: "custom", message: REQUIRED });
        return z.NEVER;
      }
      return intOf(value, ctx, opts.min ?? 0, opts.max ?? 999_999_999);
    });

/** Freiwillige Ganzzahl: leer -> null. */
export const optionalIntField = (opts: { min?: number; max?: number } = {}) =>
  z
    .string()
    .trim()
    .transform((value, ctx): number | null => (value === "" ? null : intOf(value, ctx, opts.min ?? 0, opts.max ?? 999_999_999)));

/** Kontrollkaestchen: nur angehakt wird ein Wert gesendet. */
export const checkboxField = z.string().transform((value) => value === "on" || value === "true" || value === "1");

export const requiredText = (max: number) => z.string().trim().min(1, REQUIRED).max(max, `Höchstens ${max} Zeichen.`);

/** Freiwilliger Text: leer -> null. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Höchstens ${max} Zeichen.`)
    .transform((value) => (value === "" ? null : value));

/** Freiwillige Auswahl eines Datensatzes: leer -> null, sonst UUID. */
export const optionalIdField = z
  .string()
  .trim()
  .transform((value, ctx): string | null => {
    if (value === "") return null;
    if (!z.uuid().safeParse(value).success) {
      ctx.addIssue({ code: "custom", message: "Ungültige Auswahl." });
      return z.NEVER;
    }
    return value;
  });

export const idField = z.uuid("Ungültige Kennung.");

/** Zeitpunkt aus <input type="datetime-local"> in Ortszeit des Unternehmenssitzes; leer -> null. */
export const optionalDateTimeField = z
  .string()
  .trim()
  .transform((value, ctx): Date | null => {
    if (value === "") return null;
    const date = zonedDateTimeToUtc(value);
    if (!date) {
      ctx.addIssue({ code: "custom", message: "Ungültiges Datum." });
      return z.NEVER;
    }
    return date;
  });

/** Kategoriebild: https-Adresse oder eigenes Bild aus der Medienbibliothek. */
const optionalImageUrl = z
  .string()
  .trim()
  .max(2048, "Höchstens 2048 Zeichen.")
  .transform((value, ctx): string | null => {
    if (value === "") return null;
    if (!isHttpsUrl(value) && !isMediaUrl(value)) {
      ctx.addIssue({ code: "custom", message: "Nur https-Adressen oder Bilder aus der Medienbibliothek (/media/…) sind erlaubt." });
      return z.NEVER;
    }
    return value;
  });

const localeField = z.enum(SUPPORTED_LOCALES, "Unbekannte Sprache.");

/**
 * Liest die genannten Felder als Zeichenketten aus dem Formular; fehlende Felder (z. B. nicht angehakte
 * Kontrollkaestchen) werden zu "". Dateien werden ignoriert.
 */
export function formValues<K extends string>(formData: FormData, keys: readonly K[]): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const key of keys) {
    const value = formData.get(key);
    out[key] = typeof value === "string" ? value : "";
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Anmeldung                                                           */
/* ------------------------------------------------------------------ */

export const loginFormSchema = z.object({
  email: z.string().trim().min(1, REQUIRED).max(254, "Höchstens 254 Zeichen.").pipe(z.email("Bitte eine gültige E-Mail-Adresse eingeben.")),
  password: z.string().min(1, REQUIRED).max(1000, "Höchstens 1000 Zeichen."),
});

export const totpFormSchema = z.object({
  code: z
    .string()
    .transform((value) => value.replace(/\s+/g, ""))
    .pipe(z.string().regex(/^\d{6}$/, "Der Code besteht aus 6 Ziffern.")),
});

/* ------------------------------------------------------------------ */
/* Versandtarife                                                       */
/* ------------------------------------------------------------------ */

export const SHIPPING_RATE_FIELDS = [
  "name",
  "minWeightGrams",
  "maxWeightGrams",
  "price",
  "freeAbove",
  "deliveryDaysMin",
  "deliveryDaysMax",
  "active",
] as const;

export const shippingRateFormSchema = z
  .object({
    name: requiredText(120),
    countries: z
      .array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Ungültiger Ländercode."))
      .min(1, "Mindestens ein Land auswählen.")
      .max(300)
      .transform((list) => [...new Set(list)]),
    minWeightGrams: intField({ fallback: 0, max: 10_000_000 }),
    maxWeightGrams: optionalIntField({ max: 10_000_000 }),
    price: moneyField(),
    freeAbove: optionalMoneyField(),
    deliveryDaysMin: intField({ max: 365 }),
    deliveryDaysMax: intField({ max: 365 }),
    active: checkboxField,
  })
  .superRefine((v, ctx) => {
    if (v.maxWeightGrams !== null && v.maxWeightGrams < v.minWeightGrams) {
      ctx.addIssue({ code: "custom", path: ["maxWeightGrams"], message: "Das Höchstgewicht liegt unter dem Mindestgewicht." });
    }
    if (v.deliveryDaysMax < v.deliveryDaysMin) {
      ctx.addIssue({ code: "custom", path: ["deliveryDaysMax"], message: "Das Maximum liegt unter dem Minimum." });
    }
  })
  .transform((v) => ({
    name: v.name,
    countries: v.countries,
    minWeightGrams: v.minWeightGrams,
    maxWeightGrams: v.maxWeightGrams,
    priceCents: v.price,
    freeAboveCents: v.freeAbove,
    deliveryDaysMin: v.deliveryDaysMin,
    deliveryDaysMax: v.deliveryDaysMax,
    active: v.active,
  }));
export type ShippingRateFormValues = z.output<typeof shippingRateFormSchema>;

export function parseShippingRateForm(formData: FormData): ShippingRateFormValues {
  const countries = formData.getAll("countries").filter((v): v is string => typeof v === "string");
  return shippingRateFormSchema.parse({ ...formValues(formData, SHIPPING_RATE_FIELDS), countries });
}

/* ------------------------------------------------------------------ */
/* Rabattcodes                                                         */
/* ------------------------------------------------------------------ */

export const DISCOUNT_FIELDS = ["code", "type", "value", "minOrder", "startsAt", "endsAt", "maxUses", "active"] as const;

export const discountFormSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{3,40}$/, "3 bis 40 Zeichen aus A–Z, 0–9, _ und -."),
    type: z.enum(["percent", "fixed"], "Bitte einen Typ wählen."),
    value: z.string().trim(),
    minOrder: optionalMoneyField(),
    startsAt: optionalDateTimeField,
    endsAt: optionalDateTimeField,
    maxUses: optionalIntField({ min: 1, max: 100_000_000 }),
    active: checkboxField,
  })
  .transform((v, ctx) => {
    let value = 0;
    if (v.type === "percent") {
      // Prozent -> Basispunkte (10 % = 1000).
      const bp = parsePercentToBp(v.value);
      if (bp === null || bp < 1) {
        ctx.addIssue({ code: "custom", path: ["value"], message: "Prozentwert zwischen 0,01 und 100 eingeben, z. B. 10 oder 12,5." });
      } else value = bp;
    } else {
      const cents = parseMoneyInput(v.value);
      if (cents === null || cents < 1 || cents > MAX_MONEY_CENTS) {
        ctx.addIssue({ code: "custom", path: ["value"], message: "Betrag größer als 0 eingeben, z. B. 5,00." });
      } else value = cents;
    }
    if (v.startsAt && v.endsAt && v.endsAt.getTime() <= v.startsAt.getTime()) {
      ctx.addIssue({ code: "custom", path: ["endsAt"], message: "Das Ende muss nach dem Beginn liegen." });
    }
    return {
      code: v.code,
      type: v.type,
      value,
      minOrderCents: v.minOrder ?? 0,
      startsAt: v.startsAt,
      endsAt: v.endsAt,
      maxUses: v.maxUses,
      active: v.active,
    };
  });
export type DiscountFormValues = z.output<typeof discountFormSchema>;

export function parseDiscountForm(formData: FormData): DiscountFormValues {
  return discountFormSchema.parse(formValues(formData, DISCOUNT_FIELDS));
}

/* ------------------------------------------------------------------ */
/* Produkte                                                            */
/* ------------------------------------------------------------------ */

const slugField = z
  .string()
  .trim()
  .max(200, "Höchstens 200 Zeichen.")
  .transform((value) => (value === "" ? undefined : value));

const productBaseShape = {
  slug: slugField,
  brand: optionalText(120),
  categoryId: optionalIdField,
  supplierId: optionalIdField,
  vatClass: z.enum(["standard", "reduced", "super_reduced", "zero"], "Bitte eine Steuerklasse wählen."),
  hsCode: z
    .string()
    .trim()
    .transform((value, ctx): string | null => {
      if (value === "") return null;
      if (!/^\d{4}(?:[. ]?\d{2}){0,3}$/.test(value)) {
        ctx.addIssue({ code: "custom", message: "HS-Code mit 4 bis 10 Ziffern erwartet, z. B. 6109.10." });
        return z.NEVER;
      }
      return value;
    }),
  originCountry: z
    .string()
    .trim()
    .toUpperCase()
    .transform((value, ctx): string | null => {
      if (value === "") return null;
      if (!/^[A-Z]{2}$/.test(value)) {
        ctx.addIssue({ code: "custom", message: "Zweistelligen Ländercode eingeben, z. B. IT." });
        return z.NEVER;
      }
      return value;
    }),
  featured: checkboxField,
};

export const PRODUCT_BASE_FIELDS = ["slug", "brand", "categoryId", "supplierId", "vatClass", "hsCode", "originCountry", "featured"] as const;
export const productBaseFormSchema = z.object(productBaseShape);
export type ProductBaseFormValues = z.output<typeof productBaseFormSchema>;

export const PRODUCT_CREATE_FIELDS = [...PRODUCT_BASE_FIELDS, "name", "description"] as const;
export const productCreateFormSchema = z.object({
  ...productBaseShape,
  name: requiredText(200),
  description: z.string().max(50_000, "Höchstens 50.000 Zeichen."),
});

export const PRODUCT_TRANSLATION_FIELDS = ["locale", "name", "description", "seoTitle", "seoDescription"] as const;
export const productTranslationFormSchema = z.object({
  locale: localeField,
  name: requiredText(200),
  description: z.string().max(50_000, "Höchstens 50.000 Zeichen."),
  seoTitle: optionalText(200),
  seoDescription: optionalText(500),
});

export const PRODUCT_IMAGE_FIELDS = ["url", "alt"] as const;
export const productImageFormSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, REQUIRED)
    .max(2048, "Höchstens 2048 Zeichen.")
    .refine(isHttpsUrl, "Nur https-Adressen sind erlaubt."),
  alt: optionalText(300),
});

export const VARIANT_FIELDS = [
  "sku",
  "title",
  "optionsText",
  "price",
  "compareAt",
  "cost",
  "stock",
  "allowBackorder",
  "supplierSku",
  "ean",
  "weightGrams",
  "active",
] as const;

export const variantFormSchema = z
  .object({
    sku: requiredText(64),
    title: z.string().trim().max(200, "Höchstens 200 Zeichen."),
    optionsText: z.string().max(2000, "Höchstens 2000 Zeichen."),
    price: moneyField(),
    compareAt: optionalMoneyField({ min: 1 }),
    cost: z
      .string()
      .trim()
      .transform((value) => (value === "" ? "0" : value))
      .pipe(moneyField()),
    stock: intField({ fallback: 0, max: 10_000_000 }),
    allowBackorder: checkboxField,
    supplierSku: optionalText(100),
    ean: z
      .string()
      .trim()
      .transform((value, ctx): string | null => {
        if (value === "") return null;
        if (!/^\d{8,14}$/.test(value)) {
          ctx.addIssue({ code: "custom", message: "EAN/GTIN mit 8 bis 14 Ziffern erwartet." });
          return z.NEVER;
        }
        return value;
      }),
    weightGrams: intField({ fallback: 0, max: 1_000_000 }),
    active: checkboxField,
  })
  .transform((v, ctx) => {
    const parsed = parseOptionsText(v.optionsText);
    if ("error" in parsed) ctx.addIssue({ code: "custom", path: ["optionsText"], message: parsed.error });
    if (v.compareAt !== null && v.compareAt <= v.price) {
      ctx.addIssue({ code: "custom", path: ["compareAt"], message: "Der Streichpreis muss über dem Verkaufspreis liegen." });
    }
    return {
      sku: v.sku,
      title: v.title,
      options: "error" in parsed ? {} : parsed.options,
      priceCents: v.price,
      compareAtCents: v.compareAt,
      costCents: v.cost,
      stock: v.stock,
      allowBackorder: v.allowBackorder,
      supplierSku: v.supplierSku,
      ean: v.ean,
      weightGrams: v.weightGrams,
      active: v.active,
    };
  });
export type VariantFormValues = z.output<typeof variantFormSchema>;

export function parseVariantForm(formData: FormData): VariantFormValues {
  return variantFormSchema.parse(formValues(formData, VARIANT_FIELDS));
}

/* ------------------------------------------------------------------ */
/* Kategorien                                                          */
/* ------------------------------------------------------------------ */

const categoryBaseShape = {
  slug: slugField,
  parentId: optionalIdField,
  position: intField({ fallback: 0, max: 100_000 }),
  imageUrl: optionalImageUrl,
  active: checkboxField,
};

export const CATEGORY_BASE_FIELDS = ["slug", "parentId", "position", "imageUrl", "active"] as const;
export const categoryBaseFormSchema = z.object(categoryBaseShape);

export const CATEGORY_CREATE_FIELDS = [...CATEGORY_BASE_FIELDS, "name", "description"] as const;
export const categoryCreateFormSchema = z.object({
  ...categoryBaseShape,
  name: requiredText(200),
  description: optionalText(5000),
});

export const CATEGORY_TRANSLATION_FIELDS = ["locale", "name", "description"] as const;
export const categoryTranslationFormSchema = z.object({
  locale: localeField,
  name: requiredText(200),
  description: optionalText(5000),
});

/* ------------------------------------------------------------------ */
/* Bestellungen                                                        */
/* ------------------------------------------------------------------ */

export const REFUND_FIELDS = ["orderId", "amount", "reason"] as const;
export const refundFormSchema = z
  .object({
    orderId: idField,
    amount: moneyField({ min: 1 }),
    reason: z.string().trim().min(3, "Bitte einen Grund angeben (mindestens 3 Zeichen).").max(500, "Höchstens 500 Zeichen."),
  })
  .transform((v) => ({ orderId: v.orderId, amountCents: v.amount, reason: v.reason }));

export const ORDER_NOTE_FIELDS = ["orderId", "note"] as const;
export const orderNoteFormSchema = z.object({
  orderId: idField,
  note: z.string().trim().max(5000, "Höchstens 5000 Zeichen."),
});

/* ------------------------------------------------------------------ */
/* Listenfilter                                                        */
/* ------------------------------------------------------------------ */

/** Seitenzahl aus der Adresse; alles Ungueltige wird zu 1. */
export function parsePage(value: string | undefined): number {
  if (!value || !/^\d{1,6}$/.test(value)) return 1;
  return Math.max(1, Number(value));
}

/** Ersten Wert eines searchParams-Eintrags als getrimmte Zeichenkette. */
export function firstParam(value: string | string[] | undefined): string {
  const first = Array.isArray(value) ? value[0] : value;
  return (first ?? "").trim();
}

/** Adresse mit Abfrageparametern; leere Werte entfallen. */
export function hrefWithParams(base: string, params: Record<string, string | number | undefined | null>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    query.set(key, String(value));
  }
  const qs = query.toString();
  return qs ? `${base}?${qs}` : base;
}

/* ------------------------------------------------------------------ */
/* Weitere Aktionen                                                    */
/* ------------------------------------------------------------------ */

/** Bestandskorrektur: "adjust" = Zugang/Abgang (z. B. "-3", "+10"), "set" = gezaehlter Bestand (Inventur). */
export const STOCK_FIELDS = ["productId", "variantId", "mode", "amount"] as const;
export const stockFormSchema = z
  .object({
    productId: idField,
    variantId: idField,
    mode: z.enum(["adjust", "set"], "Bitte eine Art wählen."),
    amount: z.string().trim(),
  })
  .transform((v, ctx) => {
    let amount = 0;
    if (v.mode === "set") {
      if (!/^\d{1,8}$/.test(v.amount) || Number(v.amount) > 10_000_000) {
        ctx.addIssue({ code: "custom", path: ["amount"], message: "Bestand als ganze Zahl von 0 bis 10.000.000 eingeben." });
      } else amount = Number(v.amount);
    } else if (!/^[+-]?\d{1,8}$/.test(v.amount) || Number(v.amount) === 0) {
      ctx.addIssue({ code: "custom", path: ["amount"], message: "Änderung als ganze Zahl ungleich 0 eingeben, z. B. 5 oder -2." });
    } else amount = Number(v.amount);
    return { productId: v.productId, variantId: v.variantId, mode: v.mode, amount };
  });

export const productStatusFormSchema = z.object({
  productId: idField,
  status: z.enum(["draft", "active", "archived"], "Unbekannter Status."),
});

export const moveFormSchema = z.object({
  id: idField,
  direction: z.enum(["up", "down"], "Unbekannte Richtung."),
});

export const ORDER_CANCEL_FIELDS = ["orderId", "reason"] as const;
export const orderCancelFormSchema = z.object({
  orderId: idField,
  reason: z.string().trim().max(200, "Höchstens 200 Zeichen."),
});

/**
 * Verschiebt ein Element in einer Liste um eine Stelle; liefert die neue Reihenfolge oder null,
 * wenn das Element fehlt oder bereits am Rand steht.
 */
export function moveInList<T>(list: readonly T[], item: T, direction: "up" | "down"): T[] | null {
  const index = list.indexOf(item);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= list.length) return null;
  const next = [...list];
  [next[index], next[target]] = [next[target] as T, next[index] as T];
  return next;
}

/** Kalendertag aus der Adresse (YYYY-MM-DD) oder "" bei ungueltigem Wert. */
export function parseDateParam(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : "";
}
