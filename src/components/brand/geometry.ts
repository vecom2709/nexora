/**
 * Markenangaben des NEXORA-Logos (rein, ohne React). Die Grafiken selbst liegen in public/brand/ (siehe logo.tsx).
 */

/** Markenzusatz (in allen Sprachen gleich, Teil der Marke - keine Uebersetzung). */
export const BRAND_TAGLINE = "Beyond Tomorrow";

/**
 * true, wenn der konfigurierte Shopname die Marke NEXORA ist (z. B. "NEXORA", "Nexora – Smart Shopping").
 * Nur dann zeigt das Logo den goldenen Schriftzug; sonst steht der Shopname als Text neben dem Zeichen.
 */
export function isNexoraName(name: string | null | undefined): boolean {
  if (!name) return false;
  const normalized = name.normalize("NFKC").trim().toLowerCase();
  return /^nexora(?![a-z0-9])/.test(normalized);
}
