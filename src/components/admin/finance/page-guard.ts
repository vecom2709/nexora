import "server-only";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requireBackofficeOrRedirect } from "@/server/auth";
import type { SessionUser } from "@/server/contracts";
import { can } from "@/lib/permissions";

/**
 * Angemeldetes Verwaltungskonto (jede Backoffice-Rolle) fuer eine Seite, z. B. das eigene Konto. Das Layout prueft
 * zwar ebenfalls, Seite und Layout rendern aber nebeneinander - die Seite laedt deshalb nie Daten, bevor sie selbst
 * geprueft hat. Ohne Sitzung bzw. zweiten Faktor: Umleitung zur Anmeldung.
 */
export function pageBackoffice(): Promise<SessionUser> {
  return requireBackofficeOrRedirect({ loginPath: ADMIN_ROUTES.login });
}

/** Wie pageBackoffice; `canWrite` (Berechtigung settings.write) entscheidet, ob die Seite Einstellungen zeigen darf. */
export async function pageSettingsAccess(): Promise<{ user: SessionUser; canWrite: boolean }> {
  const user = await pageBackoffice();
  return { user, canWrite: can(user.role, "settings.write") };
}
