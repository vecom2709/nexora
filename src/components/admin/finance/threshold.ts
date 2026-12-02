export type ThresholdLevel = "registered" | "ok" | "approaching" | "reached";

/**
 * Stufe der EU-Fernverkaufsschwelle (10.000 EUR netto je Kalenderjahr):
 * mit OSS-Registrierung "registered", ab 80 % "approaching", nach Ueberschreiten (> 100 %) "reached" -
 * passend zu Art. 59c MwStSystRL und zur Steuerberechnung, die erst oberhalb der Schwelle umstellt.
 */
export function thresholdLevel(turnoverCents: number, thresholdCents: number, ossRegistered: boolean): ThresholdLevel {
  if (ossRegistered) return "registered";
  if (thresholdCents <= 0 || turnoverCents > thresholdCents) return "reached";
  // Ganzzahliger Vergleich: turnover / threshold >= 80 %.
  if (turnoverCents * 5 >= thresholdCents * 4) return "approaching";
  return "ok";
}
