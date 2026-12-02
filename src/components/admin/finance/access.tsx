import "server-only";
import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { EmptyState } from "@/components/ui/layout";
import { getAdminTranslations } from "@/i18n/admin";
import { can, type Permission } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requireAnyPermission } from "@/server/auth";
import { DomainError, type SessionUser } from "@/server/contracts";

/**
 * Zugriffspruefung der Finanz- und Steuerseiten ueber die Berechtigungsmatrix (requirePermission statt requireStaff):
 * accounting (schreibend) und commercialista (lesend) gelangen so auf die Seiten, Kundenservice nicht.
 * Fehlende Anmeldung bzw. fehlender zweiter Faktor leiten zur Anmeldung um; fehlende Berechtigung zeigt einen Hinweis.
 */
export type PageAccess = { ok: true; user: SessionUser; can: (permission: Permission) => boolean } | { ok: false };

export async function pageAccess(permissions: Permission | readonly Permission[]): Promise<PageAccess> {
  const list = typeof permissions === "string" ? [permissions] : permissions;
  try {
    const user = await requireAnyPermission(list);
    return { ok: true, user, can: (permission) => can(user.role, permission) };
  } catch (error) {
    if (error instanceof DomainError) {
      if (error.code === "unauthenticated" || (error.code === "forbidden" && error.details?.reason === "mfa_required")) redirect(ADMIN_ROUTES.login);
      if (error.code === "forbidden") return { ok: false };
    }
    throw error;
  }
}

/** Hinweis bei fehlender Berechtigung (zweisprachig ueber common.errors.forbidden). */
export async function NoAccess() {
  const common = await getAdminTranslations("common");
  const t = await getAdminTranslations("finance");
  return <EmptyState icon={<ShieldAlert />} title={common("errors.forbidden")} description={t("access.hint")} />;
}
