import "server-only";

/**
 * Berechtigungen fuer Server Actions, Route Handler und Seiten.
 *
 * Die Matrix selbst liegt rein (ohne Server-Abhaengigkeiten) in src/lib/permissions.ts, damit auch
 * Client-Komponenten Navigationspunkte ausblenden koennen. Verbindlich ist immer die Serverpruefung:
 *
 *   const actor = await requirePermission("finance.write"); // wirft DomainError("unauthenticated" | "forbidden")
 *   ...
 *   await writeAudit({ action: "expense.updated", entity: "expense", entityId, actorId: actor.id, actorEmail: actor.email, ip });
 *
 * In Seiten (Server Components) mit Umleitung zur Anmeldung:
 *
 *   const user = await requirePermissionOrRedirect("finance.read", { loginPath: ADMIN_ROUTES.login });
 */
export {
  USER_ROLES,
  BACKOFFICE_ROLES,
  STAFF_ROLES,
  ADMIN_ROLES,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  can,
  canAny,
  canAssignRole,
  permissionsFor,
  isUserRole,
  isPermission,
  isBackofficeRole,
  isStaffRole,
  isAdminRole,
  type UserRole,
  type BackofficeRole,
  type Permission,
} from "@/lib/permissions";

export {
  requirePermission,
  requireAnyPermission,
  requireBackoffice,
  requirePermissionOrRedirect,
  requireBackofficeOrRedirect,
} from "./sessions";
