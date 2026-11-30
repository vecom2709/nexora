/** Geldbetraege sind Integer-Cent. Alle Rundungen kaufmaennisch (half away from zero). */

export function roundHalfUp(value: number): number {
  return value < 0 ? -Math.round(-value) : Math.round(value);
}

/** Netto aus Brutto bei Steuersatz in Basispunkten. */
export function netFromGross(grossCents: number, rateBp: number): number {
  return roundHalfUp((grossCents * 10000) / (10000 + rateBp));
}

/** Steuerbetrag auf einen Nettobetrag. */
export function vatOnNet(netCents: number, rateBp: number): number {
  return roundHalfUp((netCents * rateBp) / 10000);
}

export function percentOf(cents: number, bp: number): number {
  return roundHalfUp((cents * bp) / 10000);
}

export function formatMoney(cents: number, locale = "it", currency = "EUR"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(cents / 100);
}

export function formatRate(rateBp: number, locale = "it"): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(rateBp / 10000);
}

/** "12,50" | "12.50" | "1.234,56" -> Cent. Wirft bei ungueltiger Eingabe. */
export function parseDecimalToCents(input: string): number {
  let s = input.trim().replace(/[^\d.,-]/g, "");
  if (s === "" || s === "-") throw new Error(`Ungueltiger Betrag: "${input}"`);
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`Ungueltiger Betrag: "${input}"`);
  return roundHalfUp(n * 100);
}
