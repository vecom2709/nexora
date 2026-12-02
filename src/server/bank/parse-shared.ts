import { isValidDayKey } from "@/server/control/time";

/** Eine Buchungszeile nach dem Einlesen (CSV oder CAMT.053), vor der Speicherung. */
export type ParsedBankRow = {
  /** Zeile (CSV) bzw. laufende Nummer der Buchung (CAMT), 1-basiert - fuer Fehlermeldungen. */
  line: number;
  bookingDate: string;
  valueDate: string | null;
  /** Vorzeichenbehaftet: Gutschrift > 0, Belastung < 0. */
  amountCents: number;
  currency: string;
  counterparty: string | null;
  description: string | null;
  reference: string | null;
};

export type ParsedStatement = {
  iban: string | null;
  rows: ParsedBankRow[];
  /** Schlusssaldo laut Auszug (CAMT: CLBD, CSV: Saldo-Spalte der letzten Buchung); null = nicht enthalten. */
  closingBalance: { amountCents: number; date: string } | null;
  errors: { line: number; message: string }[];
};

export const MAX_STATEMENT_ROWS = 20_000;

/** Freitext kuerzen und Steuerzeichen entfernen; leer = null. */
export function cleanText(value: unknown, max = 500): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value)
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text === "" ? null : text.slice(0, max);
}

/**
 * Betrag in Cent aus einer Zeichenkette, ohne Fliesskomma-Arithmetik.
 * decimal: Dezimaltrennzeichen der Datei ("," italienisch/deutsch, "." englisch); null = aus dem Wert ableiten.
 * Unterstuetzt: "1.234,56", "-1.234,56", "1,234.56", "1234.56", "123,45-", "(12,00)", "+5", "€ 3,50", "EUR 3.50".
 */
export function parseAmountToCents(raw: string, decimal: "," | "." | null = null): number | null {
  let s = raw.replace(/[\s  ]/g, "").replace(/€|EUR/gi, "");
  if (s === "") return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.endsWith("-")) {
    negative = !negative;
    s = s.slice(0, -1);
  } else if (s.endsWith("+")) {
    s = s.slice(0, -1);
  }
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  if (!/^[\d.,']+$/.test(s) || !/\d/.test(s)) return null;
  s = s.replace(/'/g, "");
  let sep: "," | "." | null = decimal;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) sep = lastComma > lastDot ? "," : ".";
  else if (sep === null) {
    if (lastComma >= 0) sep = /,\d{1,2}$/.test(s) ? "," : ".";
    else if (lastDot >= 0) sep = /\.\d{3}$/.test(s) && (s.match(/\./g)?.length ?? 0) > 1 ? "," : ".";
  }
  let intPart = s;
  let fracPart = "";
  if (sep !== null) {
    const idx = s.lastIndexOf(sep);
    if (idx >= 0) {
      const thousands = sep === "," ? "." : ",";
      const fraction = s.slice(idx + 1);
      // "1.234" mit Dezimalkomma-Datei ist ein Tausenderpunkt, kein Dezimaltrenner.
      if (!fraction.includes(thousands) && fraction.length <= 2) {
        intPart = s.slice(0, idx);
        fracPart = fraction;
      } else if (lastComma >= 0 && lastDot >= 0) {
        // Beide Trennzeichen, aber mehr als zwei Nachkommastellen: kein gueltiger Geldbetrag.
        return null;
      }
      intPart = intPart.split(thousands).join("");
    }
  }
  intPart = intPart.replace(/[.,]/g, "");
  if (intPart === "" && fracPart === "") return null;
  if (!/^\d*$/.test(intPart) || !/^\d*$/.test(fracPart) || fracPart.length > 2) return null;
  const cents = Number(intPart || "0") * 100 + Number(fracPart.padEnd(2, "0") || "0");
  if (!Number.isSafeInteger(cents) || cents > 2_000_000_000) return null;
  return negative ? -cents : cents;
}

/**
 * Datum als "YYYY-MM-DD". order: "dmy" (Standard, IT/DE), "ymd" oder "mdy".
 * Unterstuetzt Trennzeichen . / - und zweistellige Jahre (20xx), ISO-Zeitstempel werden auf das Datum gekuerzt.
 */
export function parseDateToKey(raw: string, order: "dmy" | "ymd" | "mdy" = "dmy"): string | null {
  const s = raw.trim();
  if (s === "") return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(s);
  if (iso) {
    const key = `${iso[1]}-${iso[2]}-${iso[3]}`;
    return isValidDayKey(key) ? key : null;
  }
  const m = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})$/.exec(s);
  if (!m) return null;
  const [a, b, c] = [m[1] ?? "", m[2] ?? "", m[3] ?? ""];
  let y: string;
  let mo: string;
  let d: string;
  if (a.length === 4) {
    [y, mo, d] = [a, b, c];
  } else if (order === "mdy") {
    [mo, d, y] = [a, b, c];
  } else {
    [d, mo, y] = [a, b, c];
  }
  if (y.length === 2) y = `20${y}`;
  if (y.length !== 4) return null;
  const key = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  return isValidDayKey(key) ? key : null;
}

/** Waehrungscode (ISO 4217) oder EUR, wenn leer. */
export function normalizeCurrency(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim().toUpperCase();
  if (s === "" || s === "€") return "EUR";
  return /^[A-Z]{3}$/.test(s) ? s : null;
}
