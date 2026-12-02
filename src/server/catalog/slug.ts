/** Slug-Erzeugung fuer Produkte und Kategorien (reine Funktionen, ohne Datenbank). */

export const SLUG_MAX_LENGTH = 80;

/** Zeichen, die sich nicht ueber Unicode-Zerlegung (NFKD) auf ASCII abbilden lassen oder sprachueblich anders umschrieben werden. */
const TRANSLITERATION: Record<string, string> = {
  ä: "ae",
  ö: "oe",
  ü: "ue",
  ß: "ss",
  ẞ: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  å: "a",
  ł: "l",
  đ: "d",
  ð: "d",
  þ: "th",
  ı: "i",
  ħ: "h",
  "&": " and ",
  "@": " at ",
  "+": " plus ",
  "€": " eur ",
};

/**
 * Wandelt beliebigen Text in einen URL-Slug um: Kleinbuchstaben, Ziffern und einfache Bindestriche.
 * Umlaute werden deutsch umschrieben (ä -> ae), Akzente entfernt (é -> e, ñ -> n, ç -> c).
 * Liefert "" wenn kein verwertbares Zeichen uebrig bleibt.
 */
export function slugify(input: string, maxLength: number = SLUG_MAX_LENGTH): string {
  const lowered = input.normalize("NFC").toLowerCase();
  let mapped = "";
  for (const ch of lowered) mapped += TRANSLITERATION[ch] ?? ch;
  const ascii = mapped
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/['’`´]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (ascii.length <= maxLength) return ascii;
  // Moeglichst an einer Wortgrenze kuerzen.
  const cut = ascii.slice(0, maxLength);
  const lastDash = cut.lastIndexOf("-");
  const shortened = ascii.charAt(maxLength) === "-" || lastDash < maxLength / 2 ? cut : cut.slice(0, lastDash);
  return shortened.replace(/-+$/g, "");
}

/**
 * Waehlt den ersten freien Slug: base, base-2, base-3, ...
 * `taken` enthaelt die bereits vergebenen Slugs.
 */
export function nextFreeSlug(base: string, taken: Iterable<string>, maxLength: number = SLUG_MAX_LENGTH): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, maxLength - suffix.length).replace(/-+$/g, "")}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}
