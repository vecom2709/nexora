import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin/shell/admin-shell";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { loadOr, readTheme } from "@/lib/ui/server";
import { requireBackoffice } from "@/server/auth";
import { DomainError, type SessionUser } from "@/server/contracts";
import { getSettings } from "@/server/settings";

/** Nur fuer Backoffice-Rollen (inkl. bestaetigtem zweiten Faktor); alle anderen landen bei der Anmeldung. Seiten pruefen ihre konkrete Berechtigung selbst. */
async function requireBackofficeOrLogin(): Promise<SessionUser> {
  try {
    return await requireBackoffice();
  } catch (error) {
    // unauthenticated / forbidden -> Anmeldung. Alles andere (z. B. Datenbankfehler) bleibt ein Fehler.
    if (error instanceof DomainError) redirect(ADMIN_ROUTES.login);
    throw error;
  }
}

export default async function AdminPanelLayout({ children }: { children: ReactNode }) {
  const user = await requireBackofficeOrLogin();
  const [theme, shopName] = await Promise.all([
    readTheme(),
    loadOr("Einstellungen", async () => (await getSettings()).shop.name, "OMLIVO"),
  ]);

  return (
    <AdminShell user={{ name: user.name, email: user.email, role: user.role }} shopName={shopName} theme={theme.choice}>
      {children}
    </AdminShell>
  );
}
