/**
 * Reine Hilfsfunktionen des Fehlerprotokolls (ohne Datenbankzugriff).
 *
 * Fingerprint = SHA-256 aus Quelle, normalisierter Nachricht und den ersten Stack-Zeilen ("Stack-Kopf").
 * Gleiche Fehler landen so in einer Zeile mit Zaehler, statt das Protokoll zu fluten.
 */
import { createHash } from "node:crypto";
import { sanitizeAuditData } from "@/server/auth";
import { maskSecrets, sanitizeErrorText } from "@/server/shared/sanitize";

/** Anzahl Stack-Zeilen, die in den Fingerprint eingehen. */
export const STACK_HEAD_FRAMES = 3;
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_STACK_LENGTH = 8000;
export const MAX_SOURCE_LENGTH = 40;

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const HEX_RE = /\b(?:0x)?[0-9a-f]{12,}\b/gi;
const NUMBER_RE = /\d+/g;

/**
 * Nachricht fuer den Fingerprint vereinheitlichen: IDs, Zahlen und Hexwerte werden zu Platzhaltern,
 * damit "Bestellung 1234 nicht gefunden" und "Bestellung 1235 nicht gefunden" eine Gruppe bilden.
 */
export function normalizeMessage(message: string): string {
  return maskSecrets(message)
    .replace(UUID_RE, "<id>")
    .replace(HEX_RE, "<hex>")
    .replace(NUMBER_RE, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

/**
 * Die ersten Zeilen "at ..." des Stacks, ohne Zeilen-/Spaltennummern, Abfrageteile (Chunk-Hashes) und
 * absolute Pfade vor dem Projektordner - ein neuer Build mit verschobenen Zeilen bildet keine neue Gruppe.
 */
export function stackHead(stack: string | null | undefined, frames = STACK_HEAD_FRAMES): string {
  if (!stack) return "";
  return stack
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at "))
    .slice(0, frames)
    .map((line) =>
      line
        .replace(/file:\/\/\/?/g, "")
        .replace(/\?[^\s):]*/g, "")
        .replace(/:\d+(?::\d+)?(?=\)?$)/g, "")
        .replace(/(?:[A-Za-z]:)?[\\/][^\s()]*?[\\/](?=(?:src|node_modules|\.next|scripts)[\\/])/g, "")
        .replace(/\\/g, "/"),
    )
    .join("\n");
}

export function computeFingerprint(source: string, message: string, stack?: string | null): string {
  const basis = `${source}\n${normalizeMessage(message)}\n${stackHead(stack)}`;
  return createHash("sha256").update(basis).digest("hex");
}

/** Quelle als kurzer, stabiler Bezeichner ("server", "worker", "job:backup.run", ...). */
export function normalizeSource(source: string): string {
  const cleaned = source
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.:-]/g, "_")
    .slice(0, MAX_SOURCE_LENGTH);
  return cleaned === "" ? "unknown" : cleaned;
}

function scrubStrings(value: unknown): unknown {
  if (typeof value === "string") return maskSecrets(value);
  if (Array.isArray(value)) return value.map(scrubStrings);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, scrubStrings(v)]));
  }
  return value;
}

/**
 * Kontext eines Fehlers ohne Geheimnisse und personenbezogene Daten: Schluessel wie password/token/secret/cookie
 * werden maskiert (sanitizeAuditData), in allen Texten E-Mail-Adressen, URL-Abfrageteile und lange Tokens
 * (maskSecrets). Groesse und Tiefe sind begrenzt.
 */
export function scrubContext(context: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!context || typeof context !== "object") return null;
  const cleaned = scrubStrings(sanitizeAuditData(context)) as Record<string, unknown>;
  return Object.keys(cleaned).length > 0 ? cleaned : null;
}

/** Nachricht fuer die Speicherung: entschaerft (Abfrageparameter, E-Mails, Tokens) und gekuerzt. */
export function scrubMessage(message: string): string {
  const text = sanitizeErrorText(message).trim();
  return (text === "" ? "(ohne Meldung)" : text).slice(0, MAX_MESSAGE_LENGTH);
}

export function scrubStack(stack: string | null | undefined): string | null {
  if (!stack) return null;
  return maskSecrets(stack).slice(0, MAX_STACK_LENGTH);
}

/** Nachricht und Stack aus einem beliebigen geworfenen Wert. */
export function describeThrown(error: unknown): { message: string; stack: string | null; name: string | null } {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    const causeText = cause instanceof Error && cause.message && !error.message.includes(cause.message) ? `\ncause: ${cause.message}` : "";
    return { message: `${error.message}${causeText}`, stack: error.stack ?? null, name: error.name };
  }
  if (typeof error === "string") return { message: error, stack: null, name: null };
  let text: string;
  try {
    text = JSON.stringify(error) ?? String(error);
  } catch {
    text = String(error);
  }
  return { message: text, stack: null, name: null };
}
