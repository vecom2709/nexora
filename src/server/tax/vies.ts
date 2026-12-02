import "server-only";
import { z } from "zod";
import { parseVatNumber } from "./identifiers";

export const VIES_ENDPOINT = "https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number";
export const VIES_TIMEOUT_MS = 8000;

export type VatNumberCheck = { valid: boolean | null; name?: string; address?: string };

const viesResponseSchema = z.object({
  valid: z.boolean(),
  /** "VALID" | "INVALID" oder ein Stoerungscode wie "MS_UNAVAILABLE" (dann ist valid nicht aussagekraeftig). */
  userError: z.string().nullish(),
  name: z.string().nullish(),
  address: z.string().nullish(),
});

/** VIES liefert "---", wenn der Mitgliedstaat Name/Anschrift nicht herausgibt. */
function cleanText(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const text = value.replace(/\s*\n\s*/g, ", ").trim();
  return text === "" || /^-+$/.test(text) ? undefined : text;
}

/**
 * Prueft eine USt-IdNr. (mit Laenderpraefix) ueber VIES.
 * - Format offensichtlich falsch: valid=false ohne Netzaufruf.
 * - Netz-, Zeit- oder Dienstfehler: valid=null (Aufrufer darf dann kein Reverse Charge gewaehren).
 */
export async function checkVatNumber(vatNumber: string): Promise<VatNumberCheck> {
  const parsed = parseVatNumber(z.string().max(64).parse(vatNumber));
  if (!parsed || !parsed.formatValid) return { valid: false };

  let body: unknown;
  try {
    const response = await fetch(VIES_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ countryCode: parsed.viesCountryCode, vatNumber: parsed.number }),
      signal: AbortSignal.timeout(VIES_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) return { valid: null };
    body = await response.json();
  } catch {
    return { valid: null };
  }

  const result = viesResponseSchema.safeParse(body);
  if (!result.success) return { valid: null };
  const { valid, userError, name, address } = result.data;
  if (userError && userError !== "VALID" && userError !== "INVALID") return { valid: null };
  if (!valid) return { valid: false };

  const out: VatNumberCheck = { valid: true };
  const cleanName = cleanText(name);
  const cleanAddress = cleanText(address);
  if (cleanName) out.name = cleanName;
  if (cleanAddress) out.address = cleanAddress;
  return out;
}
