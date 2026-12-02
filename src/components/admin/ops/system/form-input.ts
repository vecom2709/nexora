/**
 * Eingabeschemas der zweisprachigen Verwaltungsformulare (Einstellungen, Einrichtung, Benutzer).
 * Fehlermeldungen sind Schluessel im Namensraum "ops" (validation.*), die Oberflaeche uebersetzt sie.
 * Geld wird als Euro-Text eingegeben und als Integer-Cent gespeichert, Prozente als Basispunkte.
 */
import { z } from "zod";
import { parseDecimalToCents } from "@/lib/money";

export const V = {
  required: "validation.required",
  email: "validation.email",
  amount: "validation.amount",
  percent: "validation.percent",
  integer: "validation.integer",
  tooLong: "validation.tooLong",
  choice: "validation.choice",
  iban: "validation.iban",
  passwordMismatch: "validation.passwordMismatch",
} as const;

export function formText(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

export function formChecked(formData: FormData, key: string): boolean {
  const value = formData.get(key);
  return value === "on" || value === "true" || value === "1";
}

const MAX_CENTS = 100_000_000_00; // 100 Mio. EUR als Obergrenze gegen Tippfehler

function parseAmount(raw: string): number | null {
  const text = raw.trim();
  if (text === "") return null;
  if (!/^-?[\d.,\s]+$/.test(text)) return Number.NaN;
  try {
    return parseDecimalToCents(text.replace(/\s/g, ""));
  } catch {
    return Number.NaN;
  }
}

/** Euro-Betrag >= 0 in Cent; leer = 0 (z. B. Limits: 0 = gesperrt). */
export const centsField = z.string().transform((raw, ctx) => {
  const cents = parseAmount(raw);
  if (cents === null) return 0;
  if (!Number.isFinite(cents) || cents < 0 || cents > MAX_CENTS) {
    ctx.addIssue({ code: "custom", message: V.amount });
    return z.NEVER;
  }
  return cents;
});

/** Euro-Betrag >= 0 in Cent; leer = null (nicht gesetzt). */
export const optionalCentsField = z.string().transform((raw, ctx) => {
  const cents = parseAmount(raw);
  if (cents === null) return null;
  if (!Number.isFinite(cents) || cents < 0 || cents > MAX_CENTS) {
    ctx.addIssue({ code: "custom", message: V.amount });
    return z.NEVER;
  }
  return cents;
});

function parsePercentToBp(raw: string): number | null {
  const text = raw.trim().replace(/\s|%/g, "");
  if (text === "") return null;
  if (!/^\d{1,3}(?:[.,]\d{1,2})?$/.test(text)) return Number.NaN;
  return Math.round(Number(text.replace(",", ".")) * 100);
}

/** Prozent 0-100 (bis zwei Nachkommastellen) als Basispunkte; leer = 0. */
export const bpField = z.string().transform((raw, ctx) => {
  const bp = parsePercentToBp(raw);
  if (bp === null) return 0;
  if (!Number.isFinite(bp) || bp < 0 || bp > 10_000) {
    ctx.addIssue({ code: "custom", message: V.percent });
    return z.NEVER;
  }
  return bp;
});

/** Prozent 0-100 als Basispunkte; leer = null (nicht gesetzt). */
export const optionalBpField = z.string().transform((raw, ctx) => {
  const bp = parsePercentToBp(raw);
  if (bp === null) return null;
  if (!Number.isFinite(bp) || bp < 0 || bp > 10_000) {
    ctx.addIssue({ code: "custom", message: V.percent });
    return z.NEVER;
  }
  return bp;
});

/** Ganze Zahl in Grenzen. */
export function intField(min: number, max: number) {
  return z.string().transform((raw, ctx) => {
    const text = raw.trim();
    if (!/^\d{1,9}$/.test(text)) {
      ctx.addIssue({ code: "custom", message: V.integer });
      return z.NEVER;
    }
    const value = Number.parseInt(text, 10);
    if (value < min || value > max) {
      ctx.addIssue({ code: "custom", message: V.integer });
      return z.NEVER;
    }
    return value;
  });
}

/** Optionale E-Mail-Adresse (leer erlaubt), kleingeschrieben. */
export const optionalEmailField = z
  .string()
  .trim()
  .max(254, V.tooLong)
  .transform((value) => value.toLowerCase())
  .refine((value) => value === "" || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value), V.email);

export const requiredEmailField = z
  .string()
  .trim()
  .min(1, V.required)
  .max(254, V.tooLong)
  .transform((value) => value.toLowerCase())
  .refine((value) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value), V.email);

export function textField(max: number, opts: { required?: boolean } = {}) {
  const base = z.string().trim().max(max, V.tooLong);
  return opts.required ? base.min(1, V.required) : base;
}
