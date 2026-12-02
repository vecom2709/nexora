import "server-only";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { can, type Permission } from "@/lib/permissions";
import { requireBackofficeOrRedirect } from "@/server/auth";
import type { SessionUser } from "@/server/contracts";

/**
 * Angemeldetes Verwaltungskonto fuer einen Einstellungsreiter und ob es die Berechtigung hat.
 * Ohne Berechtigung zeigt der Reiter einen Hinweis (SettingsDenied) statt einer Fehlerseite;
 * die Server Actions pruefen die Berechtigung in jedem Fall selbst.
 */
export async function settingsTabAccess(permission: Permission): Promise<{ user: SessionUser; allowed: boolean }> {
  const user = await requireBackofficeOrRedirect({ loginPath: ADMIN_ROUTES.login });
  return { user, allowed: can(user.role, permission) };
}
