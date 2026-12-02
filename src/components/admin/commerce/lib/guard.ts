import "server-only";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermission, requirePermissionOrRedirect, type Permission } from "@/server/auth";
import type { SessionUser } from "@/server/contracts";

/**
 * Zugriffsschutz fuer Seiten der Verwaltung ueber die Berechtigungsmatrix (src/lib/permissions.ts). Das Layout
 * prueft nur die Backoffice-Rolle; Seite und Layout rendern unabhaengig - deshalb prueft jede Seite selbst,
 * bevor sie Daten laedt. Ohne Sitzung bzw. zweiten Faktor: Umleitung; fehlendes Recht: DomainError("forbidden").
 */
export function requirePermissionPage(permission: Permission): Promise<SessionUser> {
  return requirePermissionOrRedirect(permission, { loginPath: ADMIN_ROUTES.login });
}

/** Server Action mit Berechtigungspruefung; Fehler werden zum ActionResult (Meldungen sichtbar wie bisher). */
export function permissionAction<T>(permission: Permission, fn: (actor: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  return runAction(async () => fn(await requirePermission(permission)), { exposeMessage: true });
}
