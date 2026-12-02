import "server-only";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermission, requirePermissionOrRedirect, type Permission } from "@/server/auth";
import type { SessionUser } from "@/server/contracts";

/**
 * @deprecated Direkt ADMIN_ROUTES.finder bzw. ADMIN_ROUTES.pricing verwenden. Bleibt als Verweis auf ADMIN_ROUTES,
 * bis alle Aufrufer umgestellt sind (keine eigenen Pfadwerte mehr).
 */
export const INTELLIGENCE_ROUTES = {
  finder: ADMIN_ROUTES.finder,
  pricing: ADMIN_ROUTES.pricing,
} as const;

/** Seite: Berechtigung pruefen; ohne Sitzung zur Anmeldung, ohne Recht DomainError("forbidden") -> error.tsx. */
export function requirePermissionPage(permission: Permission): Promise<SessionUser> {
  return requirePermissionOrRedirect(permission, { loginPath: ADMIN_ROUTES.login });
}

/**
 * Server Action mit Berechtigungspruefung. Fehler werden zu ActionResult (Code wird in der Oberflaeche
 * uebersetzt); interne Meldungen gelangen nicht in den Browser.
 */
export function permissionAction<T>(permission: Permission, fn: (actor: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  return runAction(async () => fn(await requirePermission(permission)));
}
