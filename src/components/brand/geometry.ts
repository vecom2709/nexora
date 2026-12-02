/**
 * Markenangaben von OMLIVO (rein, ohne React - auch fuer E-Mails, Rechnungen und Tests).
 */

/** Markenname (in allen Sprachen gleich). */
export const BRAND_NAME = "OMLIVO";

/** Slogan (in allen Sprachen gleich, englisch, Teil der Marke - keine Uebersetzung). */
export const BRAND_TAGLINE = "INFINITE POSSIBILITIES";

/**
 * true, wenn der konfigurierte Shopname die Marke OMLIVO ist (z. B. "OMLIVO", "Omlivo – Infinite Possibilities").
 * Nur dann erscheint der Markenschriftzug mit Slogan; sonst steht der Shopname als Text.
 */
export function isBrandName(name: string | null | undefined): boolean {
  if (!name) return false;
  const normalized = name.normalize("NFKC").trim().toLowerCase();
  return /^omlivo(?![a-z0-9])/.test(normalized);
}
