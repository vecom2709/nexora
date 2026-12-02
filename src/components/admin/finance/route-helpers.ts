import "server-only";
import type { Permission } from "@/lib/permissions";
import { requireAnyPermission } from "@/server/auth";
import { DomainError, type SessionUser } from "@/server/contracts";
import { financeErrorMessage } from "./errors";

const NO_STORE = { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" } as const;

function textResponse(status: number, message: string): Response {
  return new Response(message, { status, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });
}

/** Antwort fuer einen Fehler in einem Route Handler der Verwaltung; Unerwartetes wird nur protokolliert. */
export function errorResponse(error: unknown): Response {
  if (error instanceof DomainError) {
    const status =
      error.code === "unauthenticated"
        ? 401
        : error.code === "forbidden" || error.code === "csrf_failed"
          ? 403
          : error.code.endsWith("_not_found") || error.code === "not_found"
            ? 404
            : error.code === "rate_limited"
              ? 429
              : 400;
    return textResponse(status, financeErrorMessage(error.code));
  }
  console.error("[admin-export] Unerwarteter Fehler:", error);
  return textResponse(500, "Der Export ist fehlgeschlagen. Bitte versuchen Sie es erneut.");
}

/**
 * Fuehrt einen Route Handler nur mit einer der genannten Berechtigungen aus (Matrix aus src/lib/permissions.ts).
 * Damit erreichen auch accounting und commercialista die Exporte und Downloads, Kundenservice nicht.
 */
export async function withPermission(permissions: Permission | readonly Permission[], handler: (user: SessionUser) => Promise<Response>): Promise<Response> {
  try {
    const user = await requireAnyPermission(typeof permissions === "string" ? [permissions] : permissions);
    return await handler(user);
  } catch (error) {
    return errorResponse(error);
  }
}

/** Nur ASCII-Buchstaben, Ziffern, Punkt, Binde- und Unterstrich - sicher fuer Content-Disposition. */
export function safeFilename(name: string, fallback: string): string {
  const clean = name
    .normalize("NFD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|-+$/g, "")
    .slice(0, 150);
  return clean.length > 0 ? clean : fallback;
}

export function downloadResponse(body: BodyInit, opts: { filename: string; contentType: string; inline?: boolean; headers?: Record<string, string> }): Response {
  return new Response(body, {
    status: 200,
    headers: {
      ...NO_STORE,
      "Content-Type": opts.contentType,
      "Content-Disposition": `${opts.inline ? "inline" : "attachment"}; filename="${safeFilename(opts.filename, "download")}"`,
      ...opts.headers,
    },
  });
}

/** CSV der Module (UTF-8 mit BOM, Semikolon) als Download. */
export function csvResponse(csv: string, filename: string): Response {
  return downloadResponse(csv, { filename, contentType: "text/csv; charset=utf-8" });
}
