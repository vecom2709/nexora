/**
 * Einordnung von Fehlern aus Next.js onRequestError (src/instrumentation.ts). Rein, ohne Abhaengigkeiten.
 */

/** Erwartete Fehler (fehlende Anmeldung/Berechtigung, nicht gefunden) gehoeren nicht ins Fehlerprotokoll. */
const EXPECTED_CODES = new Set(["unauthenticated", "forbidden", "not_found", "csrf_failed", "rate_limited"]);

export function requestErrorDisposition(error: unknown): { capture: boolean; level: "warning" | "error" } {
  if (typeof error === "object" && error !== null && (error as { name?: unknown }).name === "DomainError") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && EXPECTED_CODES.has(code)) return { capture: false, level: "warning" };
    // Fachliche Fehler, die bis zur Fehlerseite durchschlagen, sind ein Hinweis, aber kein Absturz.
    return { capture: true, level: "warning" };
  }
  return { capture: true, level: "error" };
}

export type RequestErrorInfo = { path?: string; method?: string };
export type RequestErrorContext = { routerKind?: string; routePath?: string; routeType?: string; renderSource?: string };

/** Kontext fuer das Fehlerprotokoll: nur Pfad ohne Abfrageteil und Routeninformationen - keine Header, keine Cookies. */
export function requestErrorContext(error: unknown, request: RequestErrorInfo, context: RequestErrorContext): Record<string, unknown> {
  const digest = typeof error === "object" && error !== null ? (error as { digest?: unknown }).digest : undefined;
  return {
    path: (request.path ?? "").split(/[?#]/)[0]?.slice(0, 300) ?? "",
    method: typeof request.method === "string" ? request.method.slice(0, 10) : null,
    routerKind: context.routerKind ?? null,
    routePath: context.routePath ?? null,
    routeType: context.routeType ?? null,
    renderSource: context.renderSource ?? null,
    digest: typeof digest === "string" ? digest.slice(0, 100) : null,
  };
}
