import "server-only";
import type { PaginationLabels } from "@/components/ui";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermissionOrRedirect, type Permission } from "@/server/auth";
import type { SessionUser } from "@/server/contracts";
import type { AdminUiLocale } from "./format";

/** Verwaltungssprache fuer Formatierungen (de/it). */
export async function adminUiLocale(): Promise<AdminUiLocale> {
  return (await getAdminLocale()) === "it" ? "it" : "de";
}

/** Beschriftungen der Seitennavigation aus common.pagination. */
export async function paginationLabels(): Promise<PaginationLabels> {
  const t = await getAdminTranslations("common");
  const ops = await getAdminTranslations("ops");
  return {
    label: t("pagination.label"),
    previous: t("pagination.previous"),
    next: t("pagination.next"),
    page: (page) => ops("pagination.page", { page }),
    current: (page) => ops("pagination.current", { page }),
  };
}

/**
 * Seite mit konkreter Berechtigung: nicht angemeldet -> Anmeldung, fehlender zweiter Faktor -> Anmeldung,
 * fehlende Berechtigung -> DomainError("forbidden") fuer die Fehlergrenze.
 */
export function pagePermission(permission: Permission): Promise<SessionUser> {
  return requirePermissionOrRedirect(permission, { loginPath: ADMIN_ROUTES.login });
}
