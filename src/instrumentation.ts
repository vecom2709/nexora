/**
 * Next.js instrumentation hook.
 *
 * - register(): Startpruefung. In Produktion bricht der Server sofort ab, wenn APP_SECRET fehlt oder kuerzer
 *   als 32 Zeichen ist - statt erst bei der ersten Verschluesselung (TOTP, Lieferanten-Zugangsdaten) zu scheitern.
 *   Worker und setup pruefen das Geheimnis ebenfalls.
 * - onRequestError(): Fehler beim Rendern, in Route Handlern, Server Actions und im Proxy landen im eigenen
 *   Fehlerprotokoll (Modul ops, Tabelle error_events) - ohne Fremddienst. Nur Pfad ohne Abfrageteil, keine Header,
 *   keine Cookies; Nachricht und Stack werden vor dem Speichern entschaerft.
 */
import type { RequestErrorContext, RequestErrorInfo } from "@/server/ops/request-error";

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "production") {
    const { appSecret } = await import("@/lib/env");
    appSecret();
  }
}

export async function onRequestError(error: unknown, request: RequestErrorInfo, context: RequestErrorContext): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { requestErrorContext, requestErrorDisposition } = await import("@/server/ops/request-error");
    const disposition = requestErrorDisposition(error);
    if (!disposition.capture) return;
    const { captureException } = await import("@/server/ops/errors");
    await captureException("server", error, requestErrorContext(error, request, context), disposition.level);
  } catch {
    // Das Fehlerprotokoll darf die Anfrage nie zusaetzlich stoeren (captureException wirft ohnehin nicht).
  }
}
