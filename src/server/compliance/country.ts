/**
 * Erkennt das Land am Ende einer frei eingegebenen Anschrift ("..., 20121 Milano, Italia" / "... , CN").
 * Ohne erkennbares Land: null (nie raten). Rein, ohne Datenbank.
 */
import { isEuCountry } from "@/lib/countries";

const NAME_LOCALES = ["it", "de", "en", "fr", "es"] as const;

/** Historische, reservierte oder Sammel-Codes, die Intl ebenfalls benennt (z. B. DD, SU, EU) - nie als Land werten. */
const EXCLUDED_CODES = new Set([
  "AC", "AN", "BU", "CP", "CQ", "CS", "DD", "DG", "EA", "EU", "EZ", "FX", "IC", "NT", "QO", "SU", "TA", "TP", "UN", "XA", "XB", "YU", "ZR", "ZZ",
]);

let nameIndex: Map<string, string> | null = null;

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Laendernamen in den fuenf Shop-Sprachen -> ISO-Code (einmalig aufgebaut). */
function names(): Map<string, string> {
  if (nameIndex) return nameIndex;
  const index = new Map<string, string>();
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (const locale of NAME_LOCALES) {
    let display: Intl.DisplayNames;
    try {
      display = new Intl.DisplayNames([locale], { type: "region" });
    } catch {
      continue;
    }
    for (const a of letters) {
      for (const b of letters) {
        const code = `${a}${b}`;
        if (EXCLUDED_CODES.has(code)) continue;
        let name: string | undefined;
        try {
          name = display.of(code);
        } catch {
          name = undefined;
        }
        if (!name || name === code) continue;
        const key = normalize(name);
        if (key && !index.has(key)) index.set(key, code);
      }
    }
  }
  // Gaengige Kurzformen
  for (const [alias, code] of [
    ["usa", "US"],
    ["uk", "GB"],
    ["prc", "CN"],
    ["p r china", "CN"],
    ["peoples republic of china", "CN"],
    ["deutschland brd", "DE"],
  ] as const) {
    index.set(alias, code);
  }
  nameIndex = index;
  return index;
}

const ISO_CODES = new Set<string>();
function isIsoCode(code: string): boolean {
  if (ISO_CODES.size === 0) for (const code of names().values()) ISO_CODES.add(code);
  return ISO_CODES.has(code);
}

export function detectCountry(address: string | null | undefined): { code: string; eu: boolean } | null {
  if (!address) return null;
  const parts = address
    .split(/[\n,;]+/)
    .map((p) => p.trim())
    .filter((p) => p !== "");
  const last = parts[parts.length - 1];
  if (!last) return null;
  // ISO-Code als letzter Bestandteil (z. B. "IT", "CN") - nur in Grossbuchstaben, damit "it" nicht als Wort zaehlt.
  const isoMatch = /(?:^|\s)([A-Z]{2})$/.exec(last);
  if (isoMatch?.[1] && isIsoCode(isoMatch[1])) {
    const code = isoMatch[1] === "EL" ? "GR" : isoMatch[1];
    return { code, eu: isEuCountry(code) };
  }
  const key = normalize(last);
  const index = names();
  const exact = index.get(key);
  if (exact) return { code: exact, eu: isEuCountry(exact) };
  // Laendername am Ende eines Bestandteils ("20121 Milano Italia")
  const words = key.split(" ");
  for (let n = Math.min(4, words.length); n >= 1; n--) {
    const tail = words.slice(words.length - n).join(" ");
    const code = index.get(tail);
    if (code) return { code, eu: isEuCountry(code) };
  }
  return null;
}
