/** Reine Eingabehilfen der Buchhaltungs- und Einstellungsformulare (ohne Fliesskommarechnung bei Geld). */

/**
 * "12", "12,5", "12.50", "1.234,56" -> Cent als Ganzzahl; null bei ungueltiger Eingabe.
 * Erlaubt sind hoechstens zwei Nachkommastellen; Tausenderpunkte nur in Dreiergruppen.
 */
export function parseAmountToCents(input: string): number | null {
  const text = input.trim().replace(/\s|€/g, "");
  let match = /^(\d{1,3}(?:\.\d{3})+|\d{1,10})(?:,(\d{1,2}))?$/.exec(text);
  if (!match) match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const euros = Number((match[1] ?? "").replace(/\./g, ""));
  const fraction = (match[2] ?? "").padEnd(2, "0");
  const cents = euros * 100 + Number(fraction);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** "22", "24,48", "5.5" -> Basispunkte (2200, 2448, 550); null bei ungueltiger Eingabe. */
export function parsePercentToBp(input: string): number | null {
  const text = input.trim().replace(/\s|%/g, "");
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(text);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** Cent -> "1234,56" fuer ein Eingabefeld (ohne Tausendertrennung, ohne Waehrung). */
export function centsToInput(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}

/** Basispunkte -> "22" bzw. "24,48" bzw. "5,5" fuer ein Eingabefeld. */
export function bpToInput(bp: number): string {
  const whole = Math.floor(bp / 100);
  const rest = bp % 100;
  if (rest === 0) return String(whole);
  return `${whole},${String(rest).padStart(2, "0").replace(/0$/, "")}`;
}

/** IBAN-Pruefung nach ISO 13616 (Laenge 15-34, Pruefziffern modulo 97). Leerzeichen werden ignoriert. */
export function isValidIban(value: string): boolean {
  const iban = value.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    const digits = code >= 65 ? String(code - 55) : ch;
    for (const digit of digits) remainder = (remainder * 10 + (digit.charCodeAt(0) - 48)) % 97;
  }
  return remainder === 1;
}

/** Alle Werte eines Formularfelds als getrimmte Texte (Dateien und leere Werte werden ignoriert). */
export function formValues(formData: FormData, name: string): string[] {
  return formData
    .getAll(name)
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .filter((value) => value !== "");
}

/** Einzelner Textwert eines Formularfelds ("" wenn nicht vorhanden). */
export function formText(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/** true, wenn eine Checkbox angehakt ist. */
export function formChecked(formData: FormData, name: string): boolean {
  const value = formData.get(name);
  return value === "on" || value === "true" || value === "1";
}
