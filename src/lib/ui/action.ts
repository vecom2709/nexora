import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { DomainError } from "@/server/contracts";

/** Einheitliches Ergebnis von Server Actions; die Oberflaeche uebersetzt `code` (Namensraum "errors"). */
export type ActionResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; code: string; message?: string; fieldErrors?: Record<string, string[]> };

export type ActionFailure = Extract<ActionResult<never>, { ok: false }>;

export function actionError(
  code: string,
  extra: { message?: string; fieldErrors?: Record<string, string[]> } = {},
): ActionFailure {
  return { ok: false, code, ...extra };
}

/** Zod-Fehler je Feldpfad ("address.city"); Fehler ohne Pfad landen unter "_form". */
export function zodFieldErrors(error: ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.map(String).join(".") : "_form";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

export type RunActionOptions = {
  /**
   * Interne Meldung eines DomainError mit ausgeben. Nur fuer die (deutschsprachige) Verwaltung gedacht;
   * im Shop wird ausschliesslich ueber `code` uebersetzt.
   */
  exposeMessage?: boolean;
};

/**
 * Fuehrt die Logik einer Server Action aus und wandelt Fehler in ein ActionResult:
 * DomainError -> dessen code, ZodError -> "validation" mit fieldErrors, alles andere -> "internal" (wird geloggt).
 * Steuerfluss-Fehler von Next (redirect, notFound) werden unveraendert weitergereicht.
 */
export async function runAction<T>(fn: () => Promise<T> | T, opts: RunActionOptions = {}): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof DomainError) {
      return opts.exposeMessage && error.message !== error.code
        ? { ok: false, code: error.code, message: error.message }
        : { ok: false, code: error.code };
    }
    if (error instanceof ZodError) {
      return { ok: false, code: "validation", fieldErrors: zodFieldErrors(error) };
    }
    console.error("[action] Unerwarteter Fehler:", error);
    return { ok: false, code: "internal" };
  }
}

/** Erste Fehlermeldung eines Feldes (oder undefined). */
export function fieldError(result: ActionResult<unknown> | null | undefined, field: string): string | undefined {
  if (!result || result.ok) return undefined;
  return result.fieldErrors?.[field]?.[0];
}
