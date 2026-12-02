/**
 * Opportunity Score 0-100 - rein, ohne Datenbank, nachvollziehbar.
 *
 * Jeder Faktor hat ein festes Gewicht und einen Wert 0-100 oder null (= unbekannt). Unbekannte Faktoren gehen
 * NICHT mit einem angenommenen Wert ein: Der Score ist der gewichtete Mittelwert ueber die bekannten Faktoren,
 * die Abdeckung (Summe der bekannten Gewichte) wird mit ausgewiesen. Unter MIN_COVERAGE gibt es keinen Score.
 *
 * Marktdaten ohne offiziellen, kostenfreien Zugang (Suchtrend, Wettbewerb) und die Retourenquote (eigene Daten
 * erst nach Verkaeufen je Artikel) sind immer "unbekannt" - sie erscheinen mit Gewicht im Breakdown, damit
 * sichtbar bleibt, was der Score NICHT beruecksichtigt.
 */
import type { ScoreBreakdown } from "@/server/contracts";

export const SCORE_VERSION = 1;

export const SCORE_WEIGHTS = {
  margin: 25,
  deliveryTime: 10,
  euWarehouse: 10,
  stock: 10,
  imageRights: 5,
  complianceData: 10,
  categorySales: 10,
  searchTrend: 8,
  competition: 7,
  returnRate: 5,
} as const;

export type ScoreFactorKey = keyof typeof SCORE_WEIGHTS;

/** Faktoren ohne Datenquelle - immer unbekannt. */
export const ALWAYS_UNKNOWN_FACTORS: readonly ScoreFactorKey[] = ["searchTrend", "competition", "returnRate"];

/** Mindestabdeckung (Summe bekannter Gewichte in Prozent), damit ein Score vergeben wird. */
export const MIN_COVERAGE = 40;

export type ScoreInput = {
  /** Einkauf + Versand des Lieferanten in EUR-Cent; null = unbekannt. */
  landedCostCents: number | null;
  /** Referenzpreis netto in EUR-Cent: UVP des Lieferanten oder Ø eigener Netto-Verkaufspreis der Kategorie. */
  referencePriceCents: number | null;
  referenceSource: "supplier_rrp" | "category_sales" | null;
  deliveryDaysMin: number | null;
  deliveryDaysMax: number | null;
  warehouseCountry: string | null;
  warehouseInEu: boolean | null;
  stock: number | null;
  imageCount: number;
  imageRights: "unknown" | "supplier_licensed" | "own";
  /** Datenlage fuer GPSR/Produktdaten aus dem Feed. */
  data: { brand: boolean; ean: boolean; manufacturerName: boolean; manufacturerContact: boolean; safetyInfo: boolean };
  /** Verkaufte Stueck der zugeordneten Kategorie in den letzten 90 Tagen; null = keine Kategorie zuordenbar. */
  categoryUnitsSold90d: number | null;
};

const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)));

function marginFactor(input: ScoreInput): { value: number | null; note: string | null } {
  if (input.landedCostCents === null || input.referencePriceCents === null || input.referencePriceCents <= 0) return { value: null, note: null };
  const marginBp = Math.round(((input.referencePriceCents - input.landedCostCents) * 10000) / input.referencePriceCents);
  // 0 % Rohmarge -> 0 Punkte, 50 % und mehr -> 100 Punkte
  return { value: clamp(marginBp / 50), note: `${input.referenceSource ?? "reference"}:${marginBp}bp` };
}

function deliveryFactor(input: ScoreInput): { value: number | null; note: string | null } {
  const days = input.deliveryDaysMax ?? input.deliveryDaysMin;
  if (days === null) return { value: null, note: null };
  // bis 2 Tage -> 100, ab 15 Tagen -> 0
  return { value: clamp(((15 - days) / 13) * 100), note: `${days}d` };
}

function stockFactor(input: ScoreInput): { value: number | null; note: string | null } {
  if (input.stock === null) return { value: null, note: null };
  if (input.stock <= 0) return { value: 0, note: "0" };
  // logarithmisch: 1 Stueck ~ 0, 100 Stueck und mehr -> 100
  return { value: clamp((Math.log10(input.stock) / 2) * 100), note: String(input.stock) };
}

export function scoreCandidate(input: ScoreInput): { score: number | null; breakdown: ScoreBreakdown; coverage: number } {
  const values: Record<ScoreFactorKey, { value: number | null; note: string | null }> = {
    margin: marginFactor(input),
    deliveryTime: deliveryFactor(input),
    euWarehouse:
      input.warehouseInEu === null ? { value: null, note: null } : { value: input.warehouseInEu ? 100 : 0, note: input.warehouseCountry },
    stock: stockFactor(input),
    imageRights:
      input.imageCount === 0
        ? { value: 0, note: "no_images" }
        : input.imageRights === "unknown"
          ? { value: null, note: null }
          : { value: 100, note: input.imageRights },
    complianceData: (() => {
      const points = Object.values(input.data).filter(Boolean).length;
      const total = Object.keys(input.data).length;
      return { value: clamp((points / total) * 100), note: `${points}/${total}` };
    })(),
    categorySales:
      input.categoryUnitsSold90d === null
        ? { value: null, note: null }
        : { value: clamp(input.categoryUnitsSold90d * 2), note: `${input.categoryUnitsSold90d}` },
    searchTrend: { value: null, note: "no_source" },
    competition: { value: null, note: "no_source" },
    returnRate: { value: null, note: "no_source" },
  };

  const factors = (Object.keys(SCORE_WEIGHTS) as ScoreFactorKey[]).map((key) => ({
    key,
    weight: SCORE_WEIGHTS[key],
    value: values[key].value,
    note: values[key].note,
  }));
  const unknown = factors.filter((f) => f.value === null).map((f) => f.key);
  const known = factors.filter((f): f is typeof f & { value: number } => f.value !== null);
  const totalWeight = factors.reduce((s, f) => s + f.weight, 0);
  const knownWeight = known.reduce((s, f) => s + f.weight, 0);
  const coverage = totalWeight > 0 ? Math.round((knownWeight / totalWeight) * 100) : 0;
  const score = knownWeight > 0 && coverage >= MIN_COVERAGE ? clamp(known.reduce((s, f) => s + f.weight * f.value, 0) / knownWeight) : null;
  return { score, breakdown: { version: SCORE_VERSION, factors, unknown }, coverage };
}

/** Abdeckung eines gespeicherten Breakdowns in Prozent (fuer die Anzeige). */
export function coverageOf(breakdown: ScoreBreakdown | null): number | null {
  if (!breakdown) return null;
  const total = breakdown.factors.reduce((s, f) => s + f.weight, 0);
  const known = breakdown.factors.filter((f) => f.value !== null).reduce((s, f) => s + f.weight, 0);
  return total > 0 ? Math.round((known / total) * 100) : 0;
}
