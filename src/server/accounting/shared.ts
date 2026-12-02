import "server-only";
import { z } from "zod";
import { DomainError, type TaxRegime } from "@/server/contracts";
import type { TaxBreakdownLine } from "@/db/schema";

/* ------------------------------------------------------------------ */
/* Typen                                                               */
/* ------------------------------------------------------------------ */

/** Verkaeufer-Stammdaten zum Ausstellungszeitpunkt (Spalte invoices.seller). */
export const sellerSnapshotSchema = z.object({
  shopName: z.string().default(""),
  legalName: z.string().default(""),
  /** Partita IVA ohne Laenderpraefix. */
  vatNumber: z.string().default(""),
  codiceFiscale: z.string().default(""),
  address: z
    .object({
      line1: z.string().default(""),
      postalCode: z.string().default(""),
      city: z.string().default(""),
      province: z.string().default(""),
      country: z.string().default("IT"),
    })
    .prefault({}),
  pec: z.string().default(""),
  email: z.string().default(""),
  phone: z.string().default(""),
  reaNumber: z.string().default(""),
  iban: z.string().default(""),
  regime: z.enum(["forfettario", "ordinario"]).default("forfettario"),
  /** FatturaPA RegimeFiscale: RF19 (forfettario) bzw. RF01 (ordinario). */
  regimeFiscale: z.enum(["RF19", "RF01"]).default("RF19"),
});
export type SellerSnapshot = z.infer<typeof sellerSnapshotSchema>;

export function regimeFiscaleFor(regime: TaxRegime): "RF19" | "RF01" {
  return regime === "forfettario" ? "RF19" : "RF01";
}

/** Behandlungen, bei denen die IVA des Bestimmungslands ueber OSS abgefuehrt wird. */
export const OSS_TREATMENTS: readonly string[] = ["oss", "forfettario_oss"];
/** Behandlungen mit italienischer IVA (regime ordinario). */
export const DOMESTIC_TREATMENTS: readonly string[] = ["domestic", "origin_below_threshold"];

/**
 * true, wenn die in einer Kostenbuchung enthaltene Vorsteuer in der italienischen Liquidazione abziehbar ist:
 * nur italienische IVA. Ohne Landesangabe gilt der Lieferant als inlaendisch; auslaendische Umsatzsteuer
 * (z. B. deutsche USt auf einer deutschen Quittung) ist nicht abziehbar und bleibt Teil der Kosten.
 */
export function isDeductibleInputVat(country: string | null | undefined): boolean {
  const c = country?.trim().toUpperCase() ?? "";
  return c === "" || c === "IT";
}

/** Kosten einer (negativ gebuchten) Kostenzeile als positiver Aufwand; im regime ordinario ohne abziehbare Vorsteuer. */
export function costOf(row: { amountCents: number; vatCents: number; country: string | null }, costsNetOfVat: boolean): number {
  return -(costsNetOfVat && isDeductibleInputVat(row.country) ? row.amountCents - row.vatCents : row.amountCents);
}

export function isOssTreatment(treatment: string | null | undefined): boolean {
  return treatment != null && OSS_TREATMENTS.includes(treatment);
}

/** FatturaPA-Natura je Behandlung; null = steuerpflichtig mit italienischer IVA. */
export function naturaFor(treatment: string): string | null {
  switch (treatment) {
    case "forfettario_no_vat":
      return "N2.2";
    case "reverse_charge":
      return "N3.2";
    case "oss":
    case "forfettario_oss":
      return "N7";
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ */
/* Eingabepruefung                                                     */
/* ------------------------------------------------------------------ */

export const uuidSchema = z.uuid();

/** Validiert Eingaben an der Modulgrenze; Fehler werden zu DomainError("invalid_input"). */
export function parseInput<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new DomainError("invalid_input", z.prettifyError(result.error), { issues: result.error.issues });
  }
  return result.data;
}

/* ------------------------------------------------------------------ */
/* Datum (Geschaeftstag in italienischer Zeit)                         */
/* ------------------------------------------------------------------ */

const ROME_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Rome",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Kalendertag in Europe/Rome als "YYYY-MM-DD". */
export function romeDate(d: Date): string {
  const parts = ROME_PARTS.formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function romeYear(d: Date): number {
  return Number(romeDate(d).slice(0, 4));
}

/** "YYYY-MM-DD" -> lokalisierte Anzeige ohne Zeitzonenverschiebung. */
export function formatIsoDate(isoDate: string, locale: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const utc = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  return new Intl.DateTimeFormat(locale, { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(utc);
}

export type DateRange = { from: string; to: string };

/** Zeitraum (einschliesslich beider Grenzen) als Geschaeftstage. */
export function toDateRange(from: Date, to: Date): DateRange {
  const parsed = parseInput(z.object({ from: z.date(), to: z.date() }), { from, to });
  if (Number.isNaN(parsed.from.getTime()) || Number.isNaN(parsed.to.getTime())) {
    throw new DomainError("invalid_input", "Ungueltiges Datum");
  }
  const range = { from: romeDate(parsed.from), to: romeDate(parsed.to) };
  if (range.from > range.to) throw new DomainError("invalid_period", "from liegt nach to", range);
  return range;
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

export function yearRange(year: number): DateRange {
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

export function quarterRange(year: number, quarter: number): DateRange {
  const startMonth = (quarter - 1) * 3 + 1;
  const endMonth = startMonth + 2;
  return {
    from: `${year}-${pad2(startMonth)}-01`,
    to: `${year}-${pad2(endMonth)}-${pad2(lastDayOfMonth(year, endMonth))}`,
  };
}

/** "YYYY-MM-DD" -> "YYYY-MM". */
export function monthKey(isoDate: string): string {
  return isoDate.slice(0, 7);
}

/** "YYYY-MM-DD" -> "YYYY-Qn". */
export function quarterKey(isoDate: string): string {
  const month = Number(isoDate.slice(5, 7));
  return `${isoDate.slice(0, 4)}-Q${Math.floor((month - 1) / 3) + 1}`;
}

/** Alle Monate ("YYYY-MM") eines Zeitraums in aufsteigender Reihenfolge. */
export function monthsInRange(range: DateRange): string[] {
  const out: string[] = [];
  let year = Number(range.from.slice(0, 4));
  let month = Number(range.from.slice(5, 7));
  const end = monthKey(range.to);
  for (let guard = 0; guard < 1200; guard++) {
    const key = `${year}-${pad2(month)}`;
    if (key > end) break;
    out.push(key);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Geld                                                                */
/* ------------------------------------------------------------------ */

/** Cent -> Dezimaldarstellung mit zwei Nachkommastellen, ohne Fliesskomma. */
export function centsToDecimal(cents: number, separator: "." | "," = "."): string {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.trunc(abs / 100);
  const fraction = String(abs % 100).padStart(2, "0");
  return `${negative ? "-" : ""}${whole}${separator}${fraction}`;
}

/** Basispunkte -> Prozent mit zwei Nachkommastellen ("22.00"). */
export function bpToPercent(bp: number, separator: "." | "," = "."): string {
  return centsToDecimal(bp, separator);
}

/**
 * Stueckpreis in Euro als Dezimalzahl: (cents / quantity) mit `scale` Nachkommastellen,
 * kaufmaennisch gerundet, rein ganzzahlig gerechnet.
 */
export function unitPriceDecimal(totalCents: number, quantity: number, scale = 8): string {
  if (quantity <= 0) throw new DomainError("invalid_input", "quantity muss positiv sein");
  const negative = totalCents < 0;
  const factor = 10n ** BigInt(scale - 2);
  const numerator = BigInt(Math.abs(totalCents)) * factor;
  const divisor = BigInt(quantity);
  const scaled = (numerator * 2n + divisor) / (divisor * 2n);
  const digits = scaled.toString().padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale);
  return `${negative && scaled !== 0n ? "-" : ""}${whole}.${fraction}`;
}

/**
 * Verteilt `total` (>= 0) proportional zu den Gewichten; die Summe der Anteile ist exakt `total`
 * (Verfahren der groessten Reste).
 */
export function allocateProportional(total: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  const clean = weights.map((w) => (w > 0 ? w : 0));
  const sum = clean.reduce((a, b) => a + b, 0);
  if (sum === 0) return clean.map((_, i) => (i === 0 ? total : 0));
  const totalBig = BigInt(total);
  const sumBig = BigInt(sum);
  const shares = clean.map((w) => {
    const product = totalBig * BigInt(w);
    return { base: Number(product / sumBig), remainder: product % sumBig };
  });
  let rest = total - shares.reduce((a, s) => a + s.base, 0);
  const order = shares
    .map((s, index) => ({ index, remainder: s.remainder }))
    .sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1));
  const result = shares.map((s) => s.base);
  for (const entry of order) {
    if (rest <= 0) break;
    result[entry.index] = (result[entry.index] ?? 0) + 1;
    rest -= 1;
  }
  return result;
}

/** Summiert Zeilen je Steuersatz, aufsteigend nach Satz sortiert. */
export function breakdownFromLines(lines: { rateBp: number; netCents: number; vatCents: number; grossCents: number }[]): TaxBreakdownLine[] {
  const map = new Map<number, TaxBreakdownLine>();
  for (const line of lines) {
    const current = map.get(line.rateBp) ?? { rateBp: line.rateBp, netCents: 0, vatCents: 0, grossCents: 0 };
    current.netCents += line.netCents;
    current.vatCents += line.vatCents;
    current.grossCents += line.grossCents;
    map.set(line.rateBp, current);
  }
  return [...map.values()].sort((a, b) => a.rateBp - b.rateBp);
}
