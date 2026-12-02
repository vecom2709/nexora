import "server-only";
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { orders, vatRates, type TaxBreakdownLine } from "@/db/schema";
import { isEuCountry } from "@/lib/countries";
import { netFromGross, vatOnNet } from "@/lib/money";
import {
  DomainError,
  type TaxCalculationInput,
  type TaxCalculationResult,
  type TaxLineResult,
  type TaxModule,
  type TaxTreatment,
  type VatClass,
} from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { isValidCodiceFiscale, isValidPartitaIva, parseVatNumber } from "./identifiers";
import { builtinVatRateRows, resolveVatRate, type VatRateRow } from "./rates-data";
import { checkVatNumber } from "./vies";

export { isValidCodiceFiscale, isValidPartitaIva };
export type { VatRateRow };

const HOME_COUNTRY = "IT";
const VAT_CLASSES = ["standard", "reduced", "super_reduced", "zero"] as const;

/* ------------------------------------------------------------------ */
/* Hilfsfunktionen                                                     */
/* ------------------------------------------------------------------ */

const romeDateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Rome",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Kalendertag (YYYY-MM-DD) in italienischer Ortszeit - massgeblich fuer Satzwechsel. */
function romeDate(at: Date): string {
  return romeDateFormat.format(at);
}

/** ISO-Laendercode in Grossbuchstaben; das VIES/OSS-Kuerzel "EL" wird zu "GR". */
function normalizeCountry(value: string): string {
  const code = value.trim().toUpperCase();
  return code === "EL" ? "GR" : code;
}

function invalidInput(error: z.ZodError): DomainError {
  return new DomainError("invalid_input", z.prettifyError(error), { issues: error.issues });
}

const countrySchema = z.string().trim().length(2);
const vatClassSchema = z.enum(VAT_CLASSES);
const dateSchema = z.date().refine((d) => !Number.isNaN(d.getTime()), "invalid date");

/**
 * Satzzeilen eines Landes bis zum Stichtag. Ist vat_rates insgesamt leer (noch nicht befuellt),
 * gilt die eingebaute Tabelle.
 */
async function loadRateRows(country: string, onDate: string): Promise<VatRateRow[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(vatRates)
    .where(and(eq(vatRates.country, country), lte(vatRates.validFrom, onDate)));
  if (rows.length > 0) return rows;
  const any = await db.select({ country: vatRates.country }).from(vatRates).limit(1);
  if (any.length > 0) return [];
  return builtinVatRateRows().filter((r) => r.country === country && r.validFrom <= onDate);
}

function requireRate(rows: readonly VatRateRow[], country: string, vatClass: VatClass, onDate: string): number {
  const rate = resolveVatRate(rows, country, vatClass, onDate);
  if (rate === null) {
    throw new DomainError("vat_rate_missing", `Kein Umsatzsteuersatz fuer ${country}/${vatClass} zum ${onDate}.`, {
      country,
      vatClass,
      date: onDate,
    });
  }
  return rate;
}

/* ------------------------------------------------------------------ */
/* Steuersaetze                                                        */
/* ------------------------------------------------------------------ */

const getVatRateSchema = z.object({ country: countrySchema, vatClass: vatClassSchema, at: dateSchema.optional() });

export async function getVatRate(country: string, vatClass: VatClass, at?: Date): Promise<number> {
  const parsed = getVatRateSchema.safeParse({ country, vatClass, at });
  if (!parsed.success) throw invalidInput(parsed.error);
  const code = normalizeCountry(parsed.data.country);
  if (parsed.data.vatClass === "zero") return 0;
  const onDate = romeDate(parsed.data.at ?? new Date());
  return requireRate(await loadRateRows(code, onDate), code, parsed.data.vatClass, onDate);
}

/** Schreibt die eingebaute Tabelle nach vat_rates. Vorhandene (ggf. von Hand gepflegte) Zeilen bleiben unveraendert. */
export async function seedVatRates(): Promise<void> {
  const db = await getDb();
  await db.insert(vatRates).values(builtinVatRateRows()).onConflictDoNothing();
}

/** Alle gepflegten Saetze, je Land und Klasse der juengste zuerst. */
export async function listVatRates(filter?: { country?: string }): Promise<VatRateRow[]> {
  const parsed = z.object({ country: countrySchema.optional() }).optional().safeParse(filter);
  if (!parsed.success) throw invalidInput(parsed.error);
  const db = await getDb();
  const country = parsed.data?.country ? normalizeCountry(parsed.data.country) : null;
  return db
    .select()
    .from(vatRates)
    .where(country ? eq(vatRates.country, country) : undefined)
    .orderBy(asc(vatRates.country), asc(vatRates.vatClass), desc(vatRates.validFrom));
}

const upsertVatRateSchema = z.object({
  country: countrySchema,
  vatClass: vatClassSchema,
  rateBp: z.number().int().min(0).max(10000),
  validFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((s) => {
      const d = new Date(`${s}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
    }, "invalid date"),
});

/** Legt einen Satz an oder aendert ihn (Schluessel: Land, Klasse, Gueltigkeitsbeginn). */
export async function upsertVatRate(input: { country: string; vatClass: VatClass; rateBp: number; validFrom: string }): Promise<VatRateRow> {
  const parsed = upsertVatRateSchema.safeParse(input);
  if (!parsed.success) throw invalidInput(parsed.error);
  const row: VatRateRow = { ...parsed.data, country: normalizeCountry(parsed.data.country) };
  if (!isEuCountry(row.country)) {
    throw new DomainError("country_not_supported", `${row.country} ist kein EU-Mitgliedstaat.`, { country: row.country });
  }
  if (row.vatClass === "zero" && row.rateBp !== 0) {
    throw new DomainError("invalid_input", "Die Klasse zero hat immer den Satz 0.", { vatClass: row.vatClass, rateBp: row.rateBp });
  }
  const db = await getDb();
  await db
    .insert(vatRates)
    .values(row)
    .onConflictDoUpdate({ target: [vatRates.country, vatRates.vatClass, vatRates.validFrom], set: { rateBp: row.rateBp } });
  return row;
}

/* ------------------------------------------------------------------ */
/* Schwelle fuer Fernverkaeufe                                         */
/* ------------------------------------------------------------------ */

const PAID_STATUSES = ["paid", "processing", "shipped", "delivered", "partially_refunded"] as const;
/**
 * Behandlungen, die als Fernverkauf an Nichtunternehmer zaehlen (Art. 59c MwStSystRL). Massgeblich ist die
 * gespeicherte Behandlung, nicht customerType: Ein Geschaeftskunde ohne gueltige USt-IdNr. wird wie ein
 * Verbraucher besteuert und zaehlt daher mit; nur reverse_charge (gepruefte Nummer) bleibt aussen vor.
 */
const DISTANCE_SALE_TREATMENTS: readonly TaxTreatment[] = ["domestic", "oss", "forfettario_no_vat", "forfettario_oss"];
const yearSchema = z.number().int().min(2000).max(2200);

/** Beginn des Kalenderjahres in italienischer Ortszeit; am 1. Januar gilt immer MEZ (UTC+1). */
function romeYearStart(year: number): string {
  return new Date(Date.UTC(year, 0, 1) - 3_600_000).toISOString();
}

/**
 * Netto-Fernverkaeufe an Nichtunternehmer in anderen EU-Staaten (Lieferland != IT) fuer das Vorjahr und das
 * angegebene Jahr in einer Abfrage. Art. 59c MwStSystRL stellt auf beide Kalenderjahre ab. Gezaehlt wird nach
 * der gespeicherten Steuerbehandlung (siehe DISTANCE_SALE_TREATMENTS), nicht nach customerType.
 */
async function crossBorderB2cTurnoverByYear(year: number): Promise<{ previous: number; current: number }> {
  const previousStart = romeYearStart(year - 1);
  const currentStart = romeYearStart(year);
  const end = romeYearStart(year + 1);
  const db = await getDb();
  // Zeitpunkt des Umsatzes ist die Zahlung; aeltere Datensaetze ohne paidAt zaehlen zum Anlagedatum.
  const effectiveAt = sql`coalesce(${orders.paidAt}, ${orders.createdAt})`;
  const net = sql`${orders.itemsNetCents} + ${orders.shippingNetCents} - ${orders.discountNetCents}`;
  const [row] = await db
    .select({
      previous: sql<string>`coalesce(sum(${net}) filter (where ${effectiveAt} < ${currentStart}::timestamptz), 0)`,
      current: sql<string>`coalesce(sum(${net}) filter (where ${effectiveAt} >= ${currentStart}::timestamptz), 0)`,
    })
    .from(orders)
    .where(
      and(
        inArray(orders.status, [...PAID_STATUSES]),
        inArray(orders.taxTreatment, [...DISTANCE_SALE_TREATMENTS]),
        sql`upper(${orders.shippingAddress}->>'country') <> ${HOME_COUNTRY}`,
        sql`${effectiveAt} >= ${previousStart}::timestamptz`,
        sql`${effectiveAt} < ${end}::timestamptz`,
      ),
    );
  return { previous: Number(row?.previous ?? 0), current: Number(row?.current ?? 0) };
}

export async function getCrossBorderB2cTurnoverCents(year: number): Promise<number> {
  const parsed = yearSchema.safeParse(year);
  if (!parsed.success) throw invalidInput(parsed.error);
  return (await crossBorderB2cTurnoverByYear(parsed.data)).current;
}

/**
 * Bestimmungslandprinzip nach Art. 59c MwStSystRL: Die Schwelle gilt als ueberschritten (nicht nur erreicht),
 * sobald der Umsatz des Vorjahres oder der des laufenden Jahres einschliesslich der gerade berechneten
 * Lieferung ueber ossThresholdCents liegt. `currentOrderNetCents` ist der Nettowert der aktuellen Bestellung.
 */
export function exceedsDistanceSellingThreshold(
  turnover: { previous: number; current: number },
  currentOrderNetCents: number,
  thresholdCents: number,
): boolean {
  return turnover.previous > thresholdCents || turnover.current + currentOrderNetCents > thresholdCents;
}

/* ------------------------------------------------------------------ */
/* USt-IdNr.                                                           */
/* ------------------------------------------------------------------ */

export async function validateVatNumber(vatNumber: string): Promise<{ valid: boolean | null; name?: string; address?: string }> {
  const parsed = z.string().max(64).safeParse(vatNumber);
  if (!parsed.success) return { valid: false };
  return checkVatNumber(parsed.data);
}

/* ------------------------------------------------------------------ */
/* Steuerberechnung                                                    */
/* ------------------------------------------------------------------ */

const taxInputSchema = z.object({
  lines: z.array(
    z.object({
      ref: z.string(),
      vatClass: vatClassSchema,
      amountCents: z.number().int().safe(),
    }),
  ),
  shipToCountry: countrySchema,
  customerType: z.enum(["b2c", "b2b"]),
  vatNumber: z.string().nullish(),
  vatNumberValidated: z.boolean().optional(),
  at: dateSchema.optional(),
});

/** true, wenn der Kunde als Unternehmer mit gepruefter USt-IdNr. eines anderen EU-Lands gilt. */
function isValidatedEuBusiness(input: z.infer<typeof taxInputSchema>): boolean {
  if (input.customerType !== "b2b" || input.vatNumberValidated !== true || !input.vatNumber) return false;
  const parsed = parseVatNumber(input.vatNumber);
  return parsed !== null && parsed.country !== HOME_COUNTRY;
}

/**
 * Gleicht die je Position gerundete Steuer je Steuersatz so ab, dass die Steuersumme der Gruppe dem auf der
 * Gruppensumme berechneten Betrag entspricht (einzige Rundung auf der Summe). Damit gilt je Satz
 * |Steuer - vatOnNet(Netto)| <= 1 Cent, wie es das SdI fuer FatturaPA (Controllo 00421) verlangt.
 * - Bruttopreise: Bruttosumme der Gruppe bleibt erhalten; Netto = netFromGross(Bruttosumme), Steuer = Rest.
 * - Nettopreise: Nettosumme bleibt erhalten; Steuer = vatOnNet(Nettosumme).
 * Die Differenz (wenige Cent) wird centweise auf die betragsmaessig groessten Positionen verteilt;
 * netCents + vatCents == grossCents bleibt je Position gewahrt.
 */
function reconcileVatPerRate(lines: TaxLineResult[], pricesIncludeVat: boolean): void {
  const byRate = new Map<number, TaxLineResult[]>();
  for (const line of lines) {
    if (line.rateBp === 0) continue;
    const group = byRate.get(line.rateBp);
    if (group) group.push(line);
    else byRate.set(line.rateBp, [line]);
  }
  for (const [rateBp, group] of byRate) {
    const lineVat = group.reduce((s, l) => s + l.vatCents, 0);
    let targetVat: number;
    if (pricesIncludeVat) {
      const gross = group.reduce((s, l) => s + l.grossCents, 0);
      targetVat = gross - netFromGross(gross, rateBp);
    } else {
      targetVat = vatOnNet(
        group.reduce((s, l) => s + l.netCents, 0),
        rateBp,
      );
    }
    let diff = targetVat - lineVat;
    if (diff === 0) continue;
    const step = diff > 0 ? 1 : -1;
    const ordered = [...group].sort((a, b) => Math.abs(b.grossCents) - Math.abs(a.grossCents));
    for (let i = 0; diff !== 0; i = (i + 1) % ordered.length) {
      const line = ordered[i];
      if (!line) break;
      line.vatCents += step;
      if (pricesIncludeVat) line.netCents -= step;
      else line.grossCents += step;
      diff -= step;
    }
  }
}

export async function calculateTax(input: TaxCalculationInput): Promise<TaxCalculationResult> {
  const parsedInput = taxInputSchema.safeParse(input);
  if (!parsedInput.success) throw invalidInput(parsedInput.error);
  const data = parsedInput.data;

  const settings = await getSettings();
  const { regime, ossRegistered, pricesIncludeVat, ossThresholdCents } = settings.tax;
  const shipTo = normalizeCountry(data.shipToCountry);
  const allowed = settings.shop.shipToCountries.map(normalizeCountry);
  if (!isEuCountry(shipTo) || !allowed.includes(shipTo)) {
    throw new DomainError("country_not_supported", `Keine Lieferung nach ${shipTo}.`, { country: shipTo });
  }

  const at = data.at ?? new Date();
  const onDate = romeDate(at);
  const crossBorder = shipTo !== HOME_COUNTRY;
  const euBusiness = crossBorder && isValidatedEuBusiness(data);

  // Saetze je Land nur einmal laden.
  const rowsCache = new Map<string, Promise<VatRateRow[]>>();
  const rateFor = async (country: string, vatClass: VatClass): Promise<number> => {
    if (vatClass === "zero") return 0;
    let rows = rowsCache.get(country);
    if (!rows) {
      rows = loadRateRows(country, onDate);
      rowsCache.set(country, rows);
    }
    return requireRate(await rows, country, vatClass, onDate);
  };

  // Bestimmungslandprinzip fuer Fernverkaeufe an Nichtunternehmer (Art. 59c MwStSystRL): mit OSS-Registrierung
  // oder sobald die Schwelle im vorangegangenen Kalenderjahr ueberschritten wurde bzw. im laufenden Jahr mit
  // dieser Lieferung ueberschritten wird. Die Abfrage laeuft nur, wenn sie entscheidet.
  let destinationVat = false;
  if (crossBorder && !euBusiness) {
    if (ossRegistered) {
      destinationVat = true;
    } else {
      // Nettowert dieser Bestellung "ohne MwSt": Im regime ordinario mit Bruttopreisen ueber den italienischen Satz
      // (so wie die bisher im Ursprungsland versteuerten Umsaetze), sonst sind die Betraege bereits netto bzw. Endpreise.
      let currentOrderNetCents = 0;
      for (const line of data.lines) {
        currentOrderNetCents +=
          regime === "ordinario" && pricesIncludeVat ? netFromGross(line.amountCents, await rateFor(HOME_COUNTRY, line.vatClass)) : line.amountCents;
      }
      const turnover = await crossBorderB2cTurnoverByYear(Number(onDate.slice(0, 4)));
      destinationVat = exceedsDistanceSellingThreshold(turnover, currentOrderNetCents, ossThresholdCents);
    }
  }

  let treatment: TaxTreatment;
  if (regime === "ordinario") {
    if (!crossBorder) treatment = "domestic";
    else if (euBusiness) treatment = "reverse_charge";
    else treatment = destinationVat ? "oss" : "domestic";
  } else {
    treatment = destinationVat ? "forfettario_oss" : "forfettario_no_vat";
  }

  const chargesVat = treatment === "domestic" || treatment === "oss" || treatment === "forfettario_oss";
  const taxCountry =
    treatment === "oss" || treatment === "forfettario_oss" || treatment === "reverse_charge" ? shipTo : HOME_COUNTRY;

  const lines: TaxLineResult[] = [];
  for (const line of data.lines) {
    const rateBp = chargesVat ? await rateFor(taxCountry, line.vatClass) : 0;
    let netCents: number;
    let vatCents: number;
    if (pricesIncludeVat) {
      if (treatment === "reverse_charge") {
        // Der Bruttopreis enthaelt italienische IVA; der Unternehmer zahlt den Nettobetrag.
        netCents = netFromGross(line.amountCents, await rateFor(HOME_COUNTRY, line.vatClass));
        vatCents = 0;
      } else {
        // Einheitlicher Endpreis: Bei Satz 0 (forfettario_no_vat, Klasse zero) ist netto = brutto.
        netCents = netFromGross(line.amountCents, rateBp);
        vatCents = line.amountCents - netCents;
      }
    } else {
      netCents = line.amountCents;
      vatCents = vatOnNet(netCents, rateBp);
    }
    lines.push({ ref: line.ref, rateBp, netCents, vatCents, grossCents: netCents + vatCents });
  }
  if (chargesVat) reconcileVatPerRate(lines, pricesIncludeVat);

  // Aufschluesselung und Summen ausschliesslich aus den gerundeten Positionen.
  const byRate = new Map<number, TaxBreakdownLine>();
  let netCents = 0;
  let vatCents = 0;
  for (const line of lines) {
    const group = byRate.get(line.rateBp) ?? { rateBp: line.rateBp, netCents: 0, vatCents: 0, grossCents: 0 };
    group.netCents += line.netCents;
    group.vatCents += line.vatCents;
    group.grossCents += line.grossCents;
    byRate.set(line.rateBp, group);
    netCents += line.netCents;
    vatCents += line.vatCents;
  }
  const breakdown = [...byRate.values()].sort((a, b) => b.rateBp - a.rateBp);

  return { regime, treatment, taxCountry, lines, breakdown, netCents, vatCents, grossCents: netCents + vatCents };
}

const _contract: TaxModule = { calculateTax, getVatRate, validateVatNumber, seedVatRates, getCrossBorderB2cTurnoverCents };
void _contract;
