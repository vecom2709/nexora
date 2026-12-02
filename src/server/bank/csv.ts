import { parse } from "csv-parse/sync";
import { z } from "zod";
import { DomainError } from "@/server/contracts";
import {
  MAX_STATEMENT_ROWS,
  cleanText,
  normalizeCurrency,
  parseAmountToCents,
  parseDateToKey,
  type ParsedBankRow,
  type ParsedStatement,
} from "./parse-shared";

/**
 * Kontoauszug als CSV (Exporte italienischer und deutscher Banken).
 *
 * Spalten werden ueber bekannte Ueberschriften erkannt (z. B. "Data contabile", "Importo", "Dare/Avere",
 * "Buchungstag", "Betrag", "Soll/Haben", "Verwendungszweck"). Abweichende Exporte ordnet der Betreiber ueber
 * `csvMapping` zu: Zielfeld -> Spaltenueberschrift. Steuerschluessel: "_delimiter" (; , \t |),
 * "_dateFormat" (dmy | ymd | mdy), "_decimal" ("," | ".").
 */

export const CSV_FIELDS = [
  "bookingDate",
  "valueDate",
  "amount",
  "credit",
  "debit",
  "creditDebitIndicator",
  "currency",
  "counterparty",
  "description",
  "reference",
  "balance",
] as const;
export type CsvField = (typeof CSV_FIELDS)[number];

const ALIASES: Record<CsvField, string[]> = {
  bookingDate: [
    "data contabile",
    "data operazione",
    "data registrazione",
    "data",
    "buchungstag",
    "buchungsdatum",
    "datum",
    "booking date",
    "transaction date",
    "date",
  ],
  valueDate: ["data valuta", "valuta", "valutadatum", "wertstellung", "wertstellungsdatum", "value date"],
  amount: ["importo", "importo eur", "importo euro", "betrag", "betrag eur", "umsatz", "amount", "amount eur"],
  credit: ["avere", "entrate", "accrediti", "accredito", "haben", "gutschrift", "eingang", "credit"],
  debit: ["dare", "uscite", "addebiti", "addebito", "soll", "lastschrift", "ausgang", "debit"],
  creditDebitIndicator: ["soll haben", "s h", "dare avere", "segno", "credit debit", "cdi"],
  currency: ["divisa", "wahrung", "currency"],
  counterparty: [
    "beneficiario",
    "ordinante",
    "controparte",
    "beneficiario ordinante",
    "beguenstigter zahlungspflichtiger",
    "begunstigter zahlungspflichtiger",
    "auftraggeber begunstigter",
    "auftraggeber beguenstigter",
    "zahlungspflichtiger",
    "empfanger",
    "empfaenger",
    "name",
    "counterparty",
    "payee",
  ],
  description: [
    "descrizione",
    "descrizione operazione",
    "causale",
    "dettagli",
    "verwendungszweck",
    "buchungstext",
    "beschreibung",
    "description",
    "details",
  ],
  reference: ["riferimento", "cro", "trn", "id operazione", "kundenreferenz", "referenz", "end to end referenz", "reference"],
  balance: ["saldo", "saldo contabile", "saldo disponibile", "kontostand", "balance"],
};

/** Ueberschrift vergleichbar machen: Kleinbuchstaben, ohne Akzente/Umlaute, nur Buchstaben/Ziffern. */
export function normalizeHeader(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\((eur|euro|€)\)|€/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const mappingSchema = z
  .object({
    _delimiter: z.enum([";", ",", "\t", "|"]).optional(),
    _dateFormat: z.enum(["dmy", "ymd", "mdy"]).optional(),
    _decimal: z.enum([",", "."]).optional(),
    ...Object.fromEntries(CSV_FIELDS.map((f) => [f, z.string().trim().max(200).optional()])),
  })
  .strict();

export type CsvMapping = z.infer<typeof mappingSchema> & Partial<Record<CsvField, string>>;

export function parseCsvMapping(value: Record<string, string> | undefined): CsvMapping {
  if (!value) return {};
  const cleaned = Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === "string" && v.trim() !== ""));
  const result = mappingSchema.safeParse(cleaned);
  if (!result.success) {
    throw new DomainError("validation_error", z.prettifyError(result.error), { field: "csvMapping" });
  }
  return result.data;
}

function detectDelimiter(text: string): ";" | "," | "\t" | "|" {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "").slice(0, 40);
  const candidates = [";", ",", "\t", "|"] as const;
  let best: (typeof candidates)[number] = ";";
  let bestScore = -1;
  for (const c of candidates) {
    // Haeufigste Spaltenzahl > 1 ueber mehrere Zeilen spricht fuer das Trennzeichen.
    const counts = new Map<number, number>();
    for (const line of lines) {
      const n = line.split(c).length;
      if (n > 1) counts.set(n, (counts.get(n) ?? 0) + 1);
    }
    const score = Math.max(0, ...[...counts.entries()].map(([cols, freq]) => freq * Math.min(cols, 12)));
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

type ColumnMap = Partial<Record<CsvField, number>>;

function columnsFromHeader(header: string[], mapping: CsvMapping): ColumnMap {
  const normalized = header.map(normalizeHeader);
  const map: ColumnMap = {};
  for (const field of CSV_FIELDS) {
    const explicit = (mapping as Partial<Record<CsvField, string>>)[field];
    if (explicit) {
      const idx = normalized.indexOf(normalizeHeader(explicit));
      if (idx >= 0) map[field] = idx;
      continue;
    }
    for (const alias of ALIASES[field]) {
      const idx = normalized.indexOf(alias);
      if (idx >= 0 && !Object.values(map).includes(idx)) {
        map[field] = idx;
        break;
      }
    }
  }
  return map;
}

function usable(map: ColumnMap): boolean {
  return map.bookingDate !== undefined && (map.amount !== undefined || map.credit !== undefined || map.debit !== undefined);
}

/** Dezimaltrennzeichen der Datei aus den Betragsspalten ableiten ("12,34" -> ","). */
function detectDecimal(rows: string[][], columns: number[]): "," | "." {
  let comma = 0;
  let dot = 0;
  for (const row of rows.slice(0, 500)) {
    for (const c of columns) {
      const v = (row[c] ?? "").trim();
      if (/,\d{2}-?$/.test(v)) comma++;
      else if (/\.\d{2}-?$/.test(v)) dot++;
    }
  }
  return dot > comma ? "." : ",";
}

function indicatorSign(value: string): 1 | -1 | null {
  const v = normalizeHeader(value);
  if (["s", "soll", "d", "dare", "dbit", "debit", "addebito"].includes(v) || value.trim() === "-") return -1;
  if (["h", "haben", "a", "avere", "crdt", "credit", "accredito"].includes(v) || value.trim() === "+") return 1;
  return null;
}

/** Liest einen CSV-Kontoauszug. Wirft DomainError("bank_file_invalid"), wenn keine Kopfzeile erkannt wird. */
export function parseCsvStatement(content: string, rawMapping?: Record<string, string>): ParsedStatement {
  const mapping = parseCsvMapping(rawMapping);
  const text = content.replace(/^﻿/, "");
  const delimiter = mapping._delimiter ?? detectDelimiter(text);
  let records: string[][];
  try {
    records = parse(text, {
      delimiter,
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: true,
      bom: true,
    }) as string[][];
  } catch (error) {
    throw new DomainError("bank_file_invalid", `CSV nicht lesbar: ${error instanceof Error ? error.message.slice(0, 200) : "unbekannter Fehler"}`);
  }

  // Kopfzeile suchen: viele Banken stellen Kontodaten (IBAN, Zeitraum) voran.
  let headerIndex = -1;
  let columns: ColumnMap = {};
  for (let i = 0; i < Math.min(records.length, 40); i++) {
    const candidate = columnsFromHeader(records[i] ?? [], mapping);
    if (usable(candidate)) {
      headerIndex = i;
      columns = candidate;
      break;
    }
  }
  if (headerIndex < 0) {
    throw new DomainError(
      "bank_file_invalid",
      "Keine Kopfzeile mit Buchungsdatum und Betrag erkannt. Bitte die Spalten zuordnen (Buchungsdatum, Betrag bzw. Soll/Haben).",
    );
  }

  // IBAN aus den Vorzeilen (z. B. "IBAN;IT60X0542811101000000123456").
  let iban: string | null = null;
  for (const row of records.slice(0, headerIndex)) {
    const joined = row.join(" ");
    const match = /\b([A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?)\b/.exec(joined.toUpperCase());
    if (match?.[1]) {
      iban = match[1].replace(/\s+/g, "").slice(0, 34);
      break;
    }
  }

  const body = records.slice(headerIndex + 1);
  if (body.length > MAX_STATEMENT_ROWS) {
    throw new DomainError("bank_file_invalid", `Zu viele Zeilen (hoechstens ${MAX_STATEMENT_ROWS}). Bitte den Auszug in kleineren Zeitraeumen exportieren.`);
  }
  const amountColumns = [columns.amount, columns.credit, columns.debit, columns.balance].filter((c): c is number => c !== undefined);
  const decimal = mapping._decimal ?? detectDecimal(body, amountColumns);
  const order = mapping._dateFormat ?? "dmy";
  const cell = (row: string[], field: CsvField): string => {
    const idx = columns[field];
    return idx === undefined ? "" : (row[idx] ?? "").trim();
  };

  const rows: ParsedBankRow[] = [];
  const errors: { line: number; message: string }[] = [];
  const balances: { date: string; cents: number; position: number }[] = [];
  body.forEach((row, i) => {
    const line = headerIndex + i + 2;
    if (row.every((v) => v.trim() === "")) return;
    const rawDate = cell(row, "bookingDate");
    const bookingDate = parseDateToKey(rawDate, order);
    let amount: number | null = null;
    const rawAmount = cell(row, "amount");
    if (rawAmount !== "") {
      amount = parseAmountToCents(rawAmount, decimal);
      const sign = columns.creditDebitIndicator !== undefined ? indicatorSign(cell(row, "creditDebitIndicator")) : null;
      if (amount !== null && sign !== null) amount = Math.abs(amount) * sign;
    } else {
      const credit = cell(row, "credit");
      const debit = cell(row, "debit");
      const c = credit !== "" ? parseAmountToCents(credit, decimal) : null;
      const d = debit !== "" ? parseAmountToCents(debit, decimal) : null;
      if (c !== null && c !== 0) amount = Math.abs(c);
      else if (d !== null && d !== 0) amount = -Math.abs(d);
      else if (c === 0 || d === 0) amount = 0;
    }
    // Fuss-/Summenzeilen ohne Datum und Betrag (z. B. "Saldo finale") still ueberspringen.
    if (!bookingDate && (rawDate === "" || amount === null)) return;
    if (!bookingDate) {
      errors.push({ line, message: `Ungueltiges Buchungsdatum "${rawDate.slice(0, 40)}"` });
      return;
    }
    if (amount === null) {
      errors.push({ line, message: "Betrag fehlt oder ist ungueltig" });
      return;
    }
    if (amount === 0) return;
    const currency = normalizeCurrency(cell(row, "currency"));
    if (!currency) {
      errors.push({ line, message: `Ungueltige Waehrung "${cell(row, "currency").slice(0, 10)}"` });
      return;
    }
    const valueDate = parseDateToKey(cell(row, "valueDate"), order);
    rows.push({
      line,
      bookingDate,
      valueDate,
      amountCents: amount,
      currency,
      counterparty: cleanText(cell(row, "counterparty"), 300),
      description: cleanText(cell(row, "description"), 1000),
      reference: cleanText(cell(row, "reference"), 200),
    });
    const rawBalance = cell(row, "balance");
    if (rawBalance !== "") {
      const cents = parseAmountToCents(rawBalance, decimal);
      if (cents !== null) balances.push({ date: bookingDate, cents, position: i });
    }
  });

  let closingBalance: ParsedStatement["closingBalance"] = null;
  if (balances.length > 0 && rows.length > 0) {
    const maxDate = balances.reduce((m, b) => (b.date > m ? b.date : m), balances[0]?.date ?? "");
    const atMax = balances.filter((b) => b.date === maxDate);
    // Absteigend sortierte Auszuege (neueste oben): erste Zeile des letzten Tages, sonst die letzte.
    const descending = (rows[0]?.bookingDate ?? "") > (rows[rows.length - 1]?.bookingDate ?? "");
    const pick = descending ? atMax[0] : atMax[atMax.length - 1];
    if (pick) closingBalance = { amountCents: pick.cents, date: pick.date };
  }
  return { iban, rows, closingBalance, errors };
}
