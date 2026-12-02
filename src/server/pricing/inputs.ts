import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { settings as settingsTable, suppliers } from "@/db/schema";
import { DomainError } from "@/server/contracts";

/**
 * Manuell gepflegte Eingaben der Profit Engine, die das Schema (noch) nicht als Spalten kennt.
 * Gespeichert als eigener Schluessel in der Tabelle settings (wie "seed.categories"), validiert mit zod.
 *
 * - exchangeRates: Wechselkurse fuer Lieferantenpreise in Fremdwaehrung. Nur EUR ist Shop-Waehrung; Kurse werden
 *   NIE automatisch geholt oder geschaetzt, sondern vom Betreiber mit Datum und Quelle eingetragen.
 * - supplierTerms: Waehrung, Versandkosten je Stueck und Gebuehr je Bestellung eines Lieferanten.
 * - expectedDiscountBp: erwarteter Rabattanteil (Rabattcodes/Aktionen) vom Nettoerloes.
 */
export const PRICING_INPUTS_KEY = "pricing.inputs";

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, { message: "ISO-4217-Code erwartet" });

const exchangeRateSchema = z.object({
  /** EUR je 1 Einheit der Fremdwaehrung, in Millionsteln (z. B. 0,92 EUR/USD = 920000). */
  rateMicros: z.number().int().min(1).max(1_000_000_000),
  updatedAt: z.string(),
  /** Quelle bzw. Hinweis (z. B. "EZB-Referenzkurs 01.12.2026"). */
  note: z.string().max(300),
  updatedBy: z.string().nullable().default(null),
});

const supplierTermsSchema = z.object({
  currency: currencySchema.default("EUR"),
  /** Versandkosten des Lieferanten je Stueck (in Lieferantenwaehrung); null = nicht gepflegt. */
  shippingCents: z.number().int().min(0).max(10_000_000).nullable().default(null),
  /** Gebuehr des Lieferanten je Bestellung/Stueck (Dropshipping-, Bearbeitungs-, Verpackungsgebuehr); null = nicht gepflegt. */
  feeCents: z.number().int().min(0).max(10_000_000).nullable().default(null),
  updatedAt: z.string().optional(),
});

export const pricingInputsSchema = z.object({
  exchangeRates: z.record(currencySchema, exchangeRateSchema).default({}),
  supplierTerms: z.record(z.string(), supplierTermsSchema).default({}),
  expectedDiscountBp: z.number().int().min(0).max(10_000).nullable().default(null),
});

export type PricingInputs = z.infer<typeof pricingInputsSchema>;
export type ExchangeRate = z.infer<typeof exchangeRateSchema>;
export type SupplierTerms = z.infer<typeof supplierTermsSchema>;

/** Laedt die Eingaben; mit tx innerhalb der Transaktion des Aufrufers. */
export async function getPricingInputs(tx?: DbOrTx): Promise<PricingInputs> {
  const db = tx ?? (await getDb());
  const rows = await db.select().from(settingsTable).where(eq(settingsTable.key, PRICING_INPUTS_KEY)).limit(1);
  const parsed = pricingInputsSchema.safeParse(rows[0]?.value ?? {});
  // Ein beschaedigter Eintrag darf die Kalkulation nicht falsch machen: dann gilt alles als nicht gepflegt.
  return parsed.success ? parsed.data : pricingInputsSchema.parse({});
}

async function savePricingInputs(next: PricingInputs, tx?: DbOrTx): Promise<PricingInputs> {
  const value = pricingInputsSchema.parse(next);
  const db = tx ?? (await getDb());
  await db
    .insert(settingsTable)
    .values({ key: PRICING_INPUTS_KEY, value })
    .onConflictDoUpdate({ target: settingsTable.key, set: { value, updatedAt: new Date() } });
  return value;
}

const setRateSchema = z.object({
  currency: currencySchema.refine((c) => c !== "EUR", { message: "EUR ist die Shop-Waehrung und braucht keinen Kurs" }),
  rateMicros: z.number().int().min(1).max(1_000_000_000),
  note: z.string().trim().min(3).max(300),
  actorId: z.string().nullable().optional(),
});

/** Traegt einen Wechselkurs ein bzw. ersetzt ihn. */
export async function setExchangeRate(input: z.input<typeof setRateSchema>): Promise<PricingInputs> {
  const data = setRateSchema.parse(input);
  const current = await getPricingInputs();
  current.exchangeRates[data.currency] = {
    rateMicros: data.rateMicros,
    note: data.note,
    updatedAt: new Date().toISOString(),
    updatedBy: data.actorId ?? null,
  };
  return savePricingInputs(current);
}

export async function removeExchangeRate(currency: string): Promise<PricingInputs> {
  const code = currencySchema.parse(currency);
  const current = await getPricingInputs();
  delete current.exchangeRates[code];
  return savePricingInputs(current);
}

const setTermsSchema = z.object({
  supplierId: z.uuid(),
  currency: currencySchema,
  shippingCents: z.number().int().min(0).max(10_000_000).nullable(),
  feeCents: z.number().int().min(0).max(10_000_000).nullable(),
});

/** Konditionen eines Lieferanten fuer die Vollkostenrechnung. */
export async function setSupplierTerms(input: z.input<typeof setTermsSchema>): Promise<PricingInputs> {
  const data = setTermsSchema.parse(input);
  const db = await getDb();
  const found = await db.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, data.supplierId)).limit(1);
  if (found.length === 0) throw new DomainError("supplier_not_found", `Lieferant ${data.supplierId} nicht gefunden`, { supplierId: data.supplierId });
  const current = await getPricingInputs();
  current.supplierTerms[data.supplierId] = {
    currency: data.currency,
    shippingCents: data.shippingCents,
    feeCents: data.feeCents,
    updatedAt: new Date().toISOString(),
  };
  return savePricingInputs(current);
}

const discountSchema = z.number().int().min(0).max(10_000).nullable();

export async function setExpectedDiscountBp(bp: number | null): Promise<PricingInputs> {
  const value = discountSchema.parse(bp);
  const current = await getPricingInputs();
  current.expectedDiscountBp = value;
  return savePricingInputs(current);
}

/** "0,9234" | "1.0850" -> Millionstel; wirft bei ungueltiger Eingabe. */
export function parseRateToMicros(input: string): number {
  const s = input.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new DomainError("invalid_input", `Ungueltiger Kurs: "${input}"`);
  const [whole, frac = ""] = s.split(".");
  const micros = Number(whole) * 1_000_000 + Number(frac.padEnd(6, "0"));
  if (!Number.isSafeInteger(micros) || micros <= 0) throw new DomainError("invalid_input", `Ungueltiger Kurs: "${input}"`);
  return micros;
}

export function formatRateMicros(micros: number): string {
  const whole = Math.floor(micros / 1_000_000);
  const frac = String(micros % 1_000_000).padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole},${frac}` : String(whole);
}
