/**
 * Umsatzsteuersaetze der 27 EU-Mitgliedstaaten in Basispunkten (2200 = 22,00 %).
 *
 * Quelle: Europaeische Kommission, "VAT rates applied in the Member States of the European Union"
 *         (Taxes in Europe Database, TEDB) sowie die nationalen Aenderungsgesetze der unten
 *         kommentierten Satzwechsel.
 * Stand:  2026-06. Vor Produktivbetrieb und bei jeder Satzaenderung gegen TEDB pruefen;
 *         Korrekturen ohne Deployment ueber upsertVatRate() (Verwaltung).
 *
 * Lesart der Tabelle:
 * - Der erste Eintrag je Land gilt ab 2024-01-01. Spaetere Eintraege nennen nur die Klassen,
 *   die sich zu diesem Datum aendern.
 * - standard:      Normalsatz.
 * - reduced:       ermaessigter Satz. Fuehrt ein Land zwei ermaessigte Saetze, steht hier der
 *                  hoehere (vorsichtige Wahl: keine Untererhebung). Reine Dienstleistungssaetze
 *                  (z. B. Beherbergung) und Zwischensaetze ("parking rates") bleiben aussen vor;
 *                  Abweichungen sind am Land kommentiert.
 * - super_reduced: nur die stark ermaessigten Saetze unter 5 % nach Kommissionstabelle
 *                  (ES, FR, IE, IT, LU).
 * - Fehlt eine Klasse, gilt beim Nachschlagen die naechsthoehere (super_reduced -> reduced -> standard).
 * - zero ist immer 0 und steht deshalb nicht in der Tabelle.
 */
import { EU_COUNTRIES, type EuCountry } from "@/lib/countries";
import type { VatClass } from "@/server/contracts";

export type VatRatePeriod = {
  /** Gueltig ab (ISO-Datum, einschliesslich). */
  from: string;
  standard?: number;
  reduced?: number;
  super_reduced?: number;
};

export const VAT_RATES_BASELINE = "2024-01-01";

export const EU_VAT_RATE_TABLE: Record<EuCountry, VatRatePeriod[]> = {
  // Oesterreich: 20 / 13 / 10
  AT: [{ from: "2024-01-01", standard: 2000, reduced: 1300 }],
  // Belgien: 21 / 12 / 6
  BE: [{ from: "2024-01-01", standard: 2100, reduced: 1200 }],
  // Bulgarien: 20 / 9
  BG: [{ from: "2024-01-01", standard: 2000, reduced: 900 }],
  // Kroatien: 25 / 13 / 5
  HR: [{ from: "2024-01-01", standard: 2500, reduced: 1300 }],
  // Zypern: 19 / 9 / 5 (zusaetzlich 3 % fuer wenige Gueter, hier nicht abgebildet)
  CY: [{ from: "2024-01-01", standard: 1900, reduced: 900 }],
  // Tschechien: 21 / 12 (seit 2024-01-01 nur noch ein ermaessigter Satz)
  CZ: [{ from: "2024-01-01", standard: 2100, reduced: 1200 }],
  // Daenemark: 25, kein ermaessigter Satz
  DK: [{ from: "2024-01-01", standard: 2500 }],
  // Estland: 22 ab 2024-01-01, 24 ab 2025-07-01; ermaessigt 9 (13 % nur Beherbergung)
  EE: [
    { from: "2024-01-01", standard: 2200, reduced: 900 },
    { from: "2025-07-01", standard: 2400 },
  ],
  // Finnland: 24, ab 2024-09-01 25,5; ermaessigt 14, ab 2026-01-01 13,5
  FI: [
    { from: "2024-01-01", standard: 2400, reduced: 1400 },
    { from: "2024-09-01", standard: 2550 },
    { from: "2026-01-01", reduced: 1350 },
  ],
  // Frankreich: 20 / 10 / 5,5 / 2,1
  FR: [{ from: "2024-01-01", standard: 2000, reduced: 1000, super_reduced: 210 }],
  // Deutschland: 19 / 7
  DE: [{ from: "2024-01-01", standard: 1900, reduced: 700 }],
  // Griechenland: 24 / 13 / 6
  GR: [{ from: "2024-01-01", standard: 2400, reduced: 1300 }],
  // Ungarn: 27 / 18 / 5
  HU: [{ from: "2024-01-01", standard: 2700, reduced: 1800 }],
  // Irland: 23 / 13,5 / 9 / 4,8
  IE: [{ from: "2024-01-01", standard: 2300, reduced: 1350, super_reduced: 480 }],
  // Italien: 22 / 10 / 5 / 4
  IT: [{ from: "2024-01-01", standard: 2200, reduced: 1000, super_reduced: 400 }],
  // Lettland: 21 / 12 / 5
  LV: [{ from: "2024-01-01", standard: 2100, reduced: 1200 }],
  // Litauen: 21 / 9 / 5; ab 2026-01-01 ersetzt 12 % den Satz von 9 %
  LT: [
    { from: "2024-01-01", standard: 2100, reduced: 900 },
    { from: "2026-01-01", reduced: 1200 },
  ],
  // Luxemburg: 17 (seit 2024-01-01 wieder) / 8 / 3; 14 % ist Zwischensatz und nicht abgebildet
  LU: [{ from: "2024-01-01", standard: 1700, reduced: 800, super_reduced: 300 }],
  // Malta: 18 / 5 (7 % und 12 % gelten nur fuer Dienstleistungen)
  MT: [{ from: "2024-01-01", standard: 1800, reduced: 500 }],
  // Niederlande: 21 / 9
  NL: [{ from: "2024-01-01", standard: 2100, reduced: 900 }],
  // Polen: 23 / 8 / 5
  PL: [{ from: "2024-01-01", standard: 2300, reduced: 800 }],
  // Portugal (Festland): 23 / 13 / 6
  PT: [{ from: "2024-01-01", standard: 2300, reduced: 1300 }],
  // Rumaenien: 19 / 9 / 5; ab 2025-08-01 21 und einheitlich ermaessigt 11
  RO: [
    { from: "2024-01-01", standard: 1900, reduced: 900 },
    { from: "2025-08-01", standard: 2100, reduced: 1100 },
  ],
  // Slowakei: 20 / 10; ab 2025-01-01 23 / 19 / 5
  SK: [
    { from: "2024-01-01", standard: 2000, reduced: 1000 },
    { from: "2025-01-01", standard: 2300, reduced: 1900 },
  ],
  // Slowenien: 22 / 9,5 / 5
  SI: [{ from: "2024-01-01", standard: 2200, reduced: 950 }],
  // Spanien (Festland): 21 / 10 / 4
  ES: [{ from: "2024-01-01", standard: 2100, reduced: 1000, super_reduced: 400 }],
  // Schweden: 25 / 12 / 6
  SE: [{ from: "2024-01-01", standard: 2500, reduced: 1200 }],
};

export type VatRateRow = {
  country: string;
  vatClass: VatClass;
  rateBp: number;
  /** ISO-Datum YYYY-MM-DD. */
  validFrom: string;
};

const TABLE_CLASSES = ["standard", "reduced", "super_reduced"] as const;

/** Tabelle als flache Zeilen (inkl. einer zero-Zeile je Land), so wie sie in vat_rates stehen. */
export function builtinVatRateRows(): VatRateRow[] {
  const rows: VatRateRow[] = [];
  for (const country of EU_COUNTRIES) {
    for (const period of EU_VAT_RATE_TABLE[country]) {
      for (const vatClass of TABLE_CLASSES) {
        const rateBp = period[vatClass];
        if (rateBp !== undefined) rows.push({ country, vatClass, rateBp, validFrom: period.from });
      }
    }
    rows.push({ country, vatClass: "zero", rateBp: 0, validFrom: VAT_RATES_BASELINE });
  }
  return rows;
}

/** Rueckfallkette je Klasse: fehlt die Klasse im Land, gilt die naechsthoehere. */
const CLASS_FALLBACK: Record<Exclude<VatClass, "zero">, VatClass[]> = {
  standard: ["standard"],
  reduced: ["reduced", "standard"],
  super_reduced: ["super_reduced", "reduced", "standard"],
};

/**
 * Juengster Satz mit validFrom <= Stichtag aus den uebergebenen Zeilen.
 * Gibt null zurueck, wenn weder die Klasse noch eine Rueckfallklasse einen gueltigen Satz hat.
 */
export function resolveVatRate(rows: readonly VatRateRow[], country: string, vatClass: VatClass, onDate: string): number | null {
  if (vatClass === "zero") return 0;
  for (const candidate of CLASS_FALLBACK[vatClass]) {
    let best: VatRateRow | null = null;
    for (const row of rows) {
      if (row.country !== country || row.vatClass !== candidate || row.validFrom > onDate) continue;
      if (best === null || row.validFrom > best.validFrom) best = row;
    }
    if (best) return best.rateBp;
  }
  return null;
}
