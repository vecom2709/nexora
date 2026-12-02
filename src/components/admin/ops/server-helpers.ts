import "server-only";
import type { ActionResult } from "@/lib/ui/action";
import { DomainError } from "@/server/contracts";
import { formatBytes } from "./format";
import { isUuid } from "./search-params";

/** runAction-Optionen der Verwaltung: Meldung des Moduls mitgeben (wird von opsErrorMessage ausgewertet). */
export const OPS_ACTION = { exposeMessage: true } as const;

/** Liest eine UUID aus dem Formular; alles andere gilt als "nicht gefunden" (keine Rohwerte an die Module). */
export function formUuid(formData: FormData, key: string, notFoundCode: string): string {
  const value = formData.get(key);
  if (typeof value !== "string" || !isUuid(value)) throw new DomainError(notFoundCode);
  return value;
}

export function formText(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

/** Minutengenauer Schluessel, damit ein Doppelklick denselben Job nicht zweimal einreiht. */
export function minuteKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 16);
}

export { FEED_UPLOAD_MAX_BYTES, TRACKING_UPLOAD_MAX_BYTES } from "./upload-limits";

/**
 * Liest das Feld "file" einer multipart-Anfrage und prueft die Groesse serverseitig -
 * zuerst am Content-Length-Header (vor dem Einlesen), dann an der Datei selbst.
 */
export async function readUpload(request: Request, maxBytes: number): Promise<{ file: File; form: FormData }> {
  const tooLarge = () => new DomainError("file_too_large", `Höchstens ${formatBytes(maxBytes)}.`);
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes + 64 * 1024) throw tooLarge();
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) throw new DomainError("file_missing");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new DomainError("file_missing");
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new DomainError("file_missing");
  if (file.size > maxBytes) throw tooLarge();
  return { file, form };
}

/** Dateiinhalt als Text: UTF-8, bei ungueltigen Bytefolgen Windows-1252 (ueblich bei Exporten aus Warenwirtschaften). */
export async function decodeUpload(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const STATUS_BY_CODE: Record<string, number> = {
  unauthenticated: 401,
  forbidden: 403,
  csrf_failed: 403,
  file_too_large: 413,
  internal: 500,
};

/** ActionResult als JSON-Antwort eines Route Handlers (nie gecacht). */
export function jsonResult(result: ActionResult<unknown>): Response {
  const status = result.ok ? 200 : (STATUS_BY_CODE[result.code] ?? (result.code.endsWith("_not_found") ? 404 : 422));
  return Response.json(result, { status, headers: { "Cache-Control": "no-store" } });
}
