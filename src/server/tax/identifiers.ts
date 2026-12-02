/**
 * Formale Pruefung von Steuernummern (ohne Netzaufruf): Partita IVA, Codice Fiscale,
 * Formate der EU-USt-IdNrn. Reine Funktionen.
 */
import { isEuCountry } from "@/lib/countries";

/** Partita IVA: 11 Ziffern, letzte Ziffer ist Pruefziffer (Luhn-Variante). Optionales Praefix "IT". */
export function isValidPartitaIva(value: string): boolean {
  const digits = value.replace(/[\s.-]/g, "").toUpperCase().replace(/^IT/, "");
  if (!/^\d{11}$/.test(digits) || digits === "00000000000") return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const d = digits.charCodeAt(i) - 48;
    if (i % 2 === 0) sum += d;
    else sum += d * 2 > 9 ? d * 2 - 9 : d * 2;
  }
  return (10 - (sum % 10)) % 10 === digits.charCodeAt(10) - 48;
}

// Werte der Zeichen an ungeraden Positionen (1-basiert) laut DM 23.12.1976.
const CF_ODD: Record<string, number> = {
  "0": 1, "1": 0, "2": 5, "3": 7, "4": 9, "5": 13, "6": 15, "7": 17, "8": 19, "9": 21,
  A: 1, B: 0, C: 5, D: 7, E: 9, F: 13, G: 15, H: 17, I: 19, J: 21, K: 2, L: 4, M: 18,
  N: 20, O: 11, P: 3, Q: 6, R: 8, S: 12, T: 14, U: 16, V: 10, W: 22, X: 25, Y: 24, Z: 23,
};

// Aufbau inkl. Omocodia (Ziffern duerfen durch LMNPQRSTUV ersetzt sein).
const CF_PATTERN = /^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/;

/**
 * Codice Fiscale: 16-stellig (natuerliche Personen, mit Kontrollzeichen)
 * oder 11-stellig numerisch (juristische Personen, Pruefziffer wie Partita IVA).
 */
export function isValidCodiceFiscale(value: string): boolean {
  const cf = value.replace(/\s/g, "").toUpperCase();
  if (/^\d{11}$/.test(cf)) return isValidPartitaIva(cf);
  if (!CF_PATTERN.test(cf)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    const ch = cf.charAt(i);
    if (i % 2 === 0) {
      sum += CF_ODD[ch] ?? 0;
    } else {
      const code = cf.charCodeAt(i);
      sum += code >= 65 ? code - 65 : code - 48;
    }
  }
  return String.fromCharCode(65 + (sum % 26)) === cf.charAt(15);
}

/** Formate der USt-IdNrn. ohne Laenderpraefix; Schluessel ist das VIES-Praefix (Griechenland "EL"). */
const VAT_NUMBER_FORMATS: Record<string, RegExp> = {
  AT: /^U\d{8}$/,
  BE: /^[01]\d{9}$/,
  BG: /^\d{9,10}$/,
  CY: /^\d{8}[A-Z]$/,
  CZ: /^\d{8,10}$/,
  DE: /^\d{9}$/,
  DK: /^\d{8}$/,
  EE: /^\d{9}$/,
  EL: /^\d{9}$/,
  ES: /^[A-Z0-9]\d{7}[A-Z0-9]$/,
  FI: /^\d{8}$/,
  FR: /^[A-HJ-NP-Z0-9]{2}\d{9}$/,
  HR: /^\d{11}$/,
  HU: /^\d{8}$/,
  IE: /^(\d{7}[A-Z]{1,2}|\d[A-Z+*]\d{5}[A-Z])$/,
  IT: /^\d{11}$/,
  LT: /^(\d{9}|\d{12})$/,
  LU: /^\d{8}$/,
  LV: /^\d{11}$/,
  MT: /^\d{8}$/,
  NL: /^\d{9}B\d{2}$/,
  PL: /^\d{10}$/,
  PT: /^\d{9}$/,
  RO: /^\d{2,10}$/,
  SE: /^\d{12}$/,
  SI: /^\d{8}$/,
  SK: /^\d{10}$/,
};

export type ParsedVatNumber = {
  /** ISO-Land (Griechenland "GR"). */
  country: string;
  /** Praefix, wie VIES es erwartet (Griechenland "EL"). */
  viesCountryCode: string;
  /** Nummer ohne Praefix. */
  number: string;
  /** Format (und fuer Italien die Pruefziffer) stimmt. */
  formatValid: boolean;
};

/**
 * Zerlegt eine USt-IdNr. mit Laenderpraefix. Leerzeichen, Punkte und Bindestriche werden entfernt,
 * "GR" und "EL" sind gleichwertig. Gibt null zurueck, wenn kein EU-Praefix erkennbar ist.
 */
export function parseVatNumber(raw: string): ParsedVatNumber | null {
  const cleaned = raw.replace(/[\s.-]/g, "").toUpperCase();
  if (cleaned.length < 4) return null;
  const prefix = cleaned.slice(0, 2);
  const country = prefix === "EL" ? "GR" : prefix;
  if (!isEuCountry(country)) return null;
  const viesCountryCode = country === "GR" ? "EL" : country;
  const number = cleaned.slice(2);
  const pattern = VAT_NUMBER_FORMATS[viesCountryCode];
  let formatValid = pattern !== undefined && pattern.test(number);
  if (formatValid && country === "IT") formatValid = isValidPartitaIva(number);
  return { country, viesCountryCode, number, formatValid };
}
