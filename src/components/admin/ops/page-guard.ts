import "server-only";
import { redirect } from "next/navigation";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermission, requirePermissionOrRedirect, type Permission } from "@/server/auth";
import { DomainError, type SessionUser } from "@/server/contracts";

/**
 * Konto mit einer konkreten Berechtigung (Matrix src/lib/permissions.ts) fuer eine Seite. Das Layout prueft nur
 * die Backoffice-Rolle; Seite und Layout rendern nebeneinander - die Seite laedt deshalb nie Daten, bevor sie die
 * Berechtigung selbst geprueft hat. Ohne Sitzung bzw. zweiten Faktor: Umleitung; fehlendes Recht: DomainError("forbidden").
 */
export function pagePermission(permission: Permission): Promise<SessionUser> {
  return requirePermissionOrRedirect(permission, { loginPath: ADMIN_ROUTES.login });
}

/**
 * Wie pagePermission, aber ohne Recht kommt `null` zurueck (die Seite zeigt dann einen Hinweis statt Daten);
 * nicht Angemeldete landen bei der Anmeldung.
 */
export async function pagePermissionOrNull(permission: Permission): Promise<SessionUser | null> {
  try {
    return await requirePermission(permission);
  } catch (error) {
    if (error instanceof DomainError) {
      if (error.code === "forbidden" && error.details?.reason !== "mfa_required") return null;
      redirect(ADMIN_ROUTES.login);
    }
    throw error;
  }
}
