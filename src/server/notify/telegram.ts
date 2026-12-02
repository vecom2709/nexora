/**
 * Telegram Bot API (https://core.telegram.org/bots/api#sendmessage) fuer Betreiber-Meldungen.
 *
 * Datenschutz: In Telegram-Nachrichten landen KEINE personenbezogenen Kundendaten. Uebernommen werden nur
 * Felder einer festen Positivliste (Bestellnummer, Betraege, Anzahlen, Status- und Grundcodes); Texte mit
 * "@" (E-Mail-Adressen) oder langen Ziffernfolgen (Telefon, IBAN) werden verworfen.
 *
 * Sicherheit: Der Bot-Token steht in der Anfrage-URL. Er erscheint nie in Fehlermeldungen oder Logs –
 * jede Meldung wird vor der Rueckgabe zusaetzlich um den Token bereinigt.
 */

export const TELEGRAM_API_BASE = "https://api.telegram.org";
/** Telegram erlaubt 4096 Zeichen; der Jobtyp notify.telegram begrenzt auf 4000. */
export const TELEGRAM_MAX_TEXT = 4000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_STRING_LENGTH = 120;

/** Eigene Belegnummern (z. B. "O-2026-000123"): erlaubt, aber nur im Nummernformat. */
const NUMBER_KEYS = new Set(["orderNumber", "purchaseOrderNumber", "ticketNumber", "returnNumber", "invoiceNumber"]);
const NUMBER_FORMAT = /^[A-Za-z0-9][A-Za-z0-9\-/ ]{0,40}$/;

/** Textfelder, die uebernommen werden duerfen (keine Namen, Adressen, E-Mails, Telefonnummern). */
const SAFE_STRING_KEYS = new Set([
  ...NUMBER_KEYS,
  "status",
  "previousStatus",
  "reason",
  "code",
  "currency",
  "sku",
  "productSlug",
  "supplierName",
  "mode",
  "channel",
  "period",
  "date",
  "dueDate",
  "evidenceDueBy",
]);

export type SafeTelegramValue = string | number | boolean;

function isSafeString(value: string): boolean {
  if (value.length === 0 || value.length > MAX_STRING_LENGTH) return false;
  if (value.includes("@")) return false;
  // Lange Ziffernfolgen (Telefon, IBAN, Kartennummern) – auch mit Leerzeichen/Bindestrichen dazwischen.
  if (/(?:\d[\s\-./]?){9,}/.test(value)) return false;
  return true;
}

/**
 * Filtert Meldungsdaten auf unbedenkliche Felder:
 * - Geldbetraege (Schluessel endet auf "Cents", ganzzahlig) und Anzahlen (endet auf "Count"/"count", ganzzahlig),
 * - boolesche Werte,
 * - Textfelder der Positivliste ohne E-Mail-Adressen und lange Ziffernfolgen.
 */
export function sanitizeTelegramData(data: Record<string, unknown>): Record<string, SafeTelegramValue> {
  const out: Record<string, SafeTelegramValue> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(key)) continue;
    if (typeof value === "number") {
      if (Number.isInteger(value) && (/Cents$/.test(key) || /(?:Count|count)$/.test(key))) out[key] = value;
      continue;
    }
    if (typeof value === "boolean") {
      out[key] = value;
      continue;
    }
    if (value instanceof Date && !Number.isNaN(value.getTime()) && SAFE_STRING_KEYS.has(key)) {
      out[key] = value.toISOString().slice(0, 16).replace("T", " ");
      continue;
    }
    if (typeof value === "string" && SAFE_STRING_KEYS.has(key)) {
      const trimmed = value.replace(/[\r\n\t]+/g, " ").trim();
      if (NUMBER_KEYS.has(key) ? NUMBER_FORMAT.test(trimmed) : isSafeString(trimmed)) out[key] = trimmed;
    }
  }
  return out;
}

function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")} EUR`;
}

/** "order_paid" -> "order paid"; nur sichere Zeichen. */
export function kindLabel(kind: string): string {
  const cleaned = kind.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 100);
  return cleaned.replace(/[_.-]+/g, " ").trim() || "notification";
}

/** Klartext der Telegram-Nachricht (ohne Formatierung, damit keine Markdown-/HTML-Injektion moeglich ist). */
export function buildTelegramText(kind: string, data: Record<string, unknown>, shopName: string): string {
  const safe = sanitizeTelegramData(data);
  const subject = typeof data.subject === "string" && isSafeString(data.subject.trim()) ? data.subject.trim() : null;
  const lines = [`[${shopName.slice(0, 60)}] ${subject ?? kindLabel(kind)}`];
  for (const [key, value] of Object.entries(safe)) {
    const shown = typeof value === "number" && /Cents$/.test(key) ? formatCents(value) : String(value);
    lines.push(`${key}: ${shown}`);
  }
  return lines.join("\n").slice(0, TELEGRAM_MAX_TEXT);
}

export type TelegramSendResult =
  | { ok: true }
  | {
      ok: false;
      /** HTTP-Status; null = Netzwerkfehler/Zeitueberschreitung. */
      status: number | null;
      error: string;
      /** Von Telegram bei 429 vorgegebene Wartezeit. */
      retryAfterSeconds?: number;
      /** true = Wiederholen bringt nichts (falscher Token, unbekannter Chat, Bot blockiert). */
      permanent: boolean;
    };

/** Entfernt den Token aus jeder Meldung (auch URL-kodiert). */
export function redactToken(text: string, token: string): string {
  if (!token) return text;
  let out = text.split(token).join("[redacted]");
  const encoded = encodeURIComponent(token);
  if (encoded !== token) out = out.split(encoded).join("[redacted]");
  return out;
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Sendet eine Nachricht. Wirft nie; das Ergebnis sagt, ob und warum es nicht geklappt hat. */
export async function sendTelegramMessage(
  input: { token: string; chatId: string; text: string },
  fetchImpl: FetchLike = (url, init) => fetch(url, init),
): Promise<TelegramSendResult> {
  const token = input.token.trim();
  const chatId = input.chatId.trim();
  if (!token || !chatId) return { ok: false, status: null, error: "not_connected", permanent: true };
  const text = input.text.slice(0, TELEGRAM_MAX_TEXT);
  try {
    const response = await fetchImpl(`${TELEGRAM_API_BASE}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    type TelegramBody = { ok?: boolean; description?: unknown; parameters?: { retry_after?: unknown } };
    const body: TelegramBody | null = await response.json().then(
      (value: unknown) => (value && typeof value === "object" ? (value as TelegramBody) : null),
      () => null,
    );
    if (response.ok && body?.ok === true) return { ok: true };
    const description = typeof body?.description === "string" ? body.description.slice(0, 300) : `HTTP ${response.status}`;
    const retryAfter = typeof body?.parameters?.retry_after === "number" ? body.parameters.retry_after : undefined;
    return {
      ok: false,
      status: response.status,
      error: redactToken(description, token),
      ...(retryAfter !== undefined ? { retryAfterSeconds: retryAfter } : {}),
      // 400 (Chat nicht gefunden), 401 (Token ungueltig), 403 (Bot blockiert), 404 (falsche URL/Token) sind dauerhaft.
      permanent: [400, 401, 403, 404].includes(response.status),
    };
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { ok: false, status: null, error: redactToken(message, token).slice(0, 300), permanent: false };
  }
}
