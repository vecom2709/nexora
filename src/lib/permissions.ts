/**
 * Rollen und Berechtigungsmatrix (rein, ohne Server-Abhaengigkeiten).
 *
 * Diese Datei darf auch in Client-Komponenten importiert werden (z. B. um Navigationspunkte auszublenden).
 * Die verbindliche Pruefung passiert immer serverseitig: requirePermission() aus "@/server/auth".
 *
 * Rollen:
 * - owner           Eigentuemer: alles, inkl. Eigentuemer verwalten
 * - admin           Administrator: alles ausser Eigentuemer verwalten
 * - staff, support  Kundenservice (staff ist der fruehere Name, gleichwertig mit support)
 * - accounting      Buchhaltung: Finanzen, Steuern, Belege, Ausgaben, Auswertungen, Stripe; Bestellungen lesen
 * - commercialista  Steuerberater: nur lesend (Finanzen, Steuern, Belege) plus Export
 * - customer        Kunde: keine Verwaltungsrechte
 */

export const USER_ROLES = ["customer", "staff", "admin", "owner", "accounting", "support", "commercialista"] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** Alle Rollen mit Zugang zur Verwaltung (/admin). */
export const BACKOFFICE_ROLES = ["owner", "admin", "staff", "support", "accounting", "commercialista"] as const satisfies readonly UserRole[];
export type BackofficeRole = (typeof BACKOFFICE_ROLES)[number];

/** Rollen, die requireStaff() bestehen (bisherige Verwaltungsseiten). accounting/commercialista gehoeren NICHT dazu. */
export const STAFF_ROLES = ["owner", "admin", "staff", "support"] as const satisfies readonly UserRole[];

/** Rollen, die requireAdmin() bestehen. */
export const ADMIN_ROLES = ["owner", "admin"] as const satisfies readonly UserRole[];

export const PERMISSIONS = [
  "orders.read",
  "orders.write",
  "refunds.create",
  "customers.read",
  "customers.write",
  "products.read",
  "products.write",
  "products.publish",
  "suppliers.read",
  "suppliers.write",
  "purchase_orders.send",
  "finance.read",
  "finance.write",
  "finance.export",
  "invoices.read",
  "invoices.write",
  "expenses.read",
  "expenses.write",
  "reports.read",
  "tax.read",
  "tax.prepare",
  "service.read",
  "service.write",
  "marketing.read",
  "marketing.write",
  "control.read",
  "control.write",
  "control.killswitch",
  "users.manage",
  "owners.manage",
  "settings.write",
  "system.read",
  "system.write",
  "backups.manage",
  "stripe.read",
  "audit.read",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL: readonly Permission[] = PERMISSIONS;

/**
 * Kundenservice: Bestellungen lesen und pflegen (Notiz, Bestaetigung erneut senden, als zugestellt markieren,
 * unbezahlte Bestellung stornieren). Erstattungen (Geldfluss) bleiben bei Eigentuemer und Administrator.
 */
const CUSTOMER_SERVICE: readonly Permission[] = ["orders.read", "orders.write", "customers.read", "service.read", "service.write"];

/** Berechtigungsmatrix. Aenderungen nur zentral (Architektur) und mit Test in src/server/auth/permissions.test.ts. */
export const ROLE_PERMISSIONS: { readonly [R in UserRole]: readonly Permission[] } = {
  owner: ALL,
  admin: ALL.filter((p) => p !== "owners.manage"),
  staff: CUSTOMER_SERVICE,
  support: CUSTOMER_SERVICE,
  accounting: [
    "orders.read",
    "finance.read",
    "finance.write",
    "finance.export",
    "invoices.read",
    "invoices.write",
    "expenses.read",
    "expenses.write",
    "reports.read",
    "tax.read",
    "tax.prepare",
    "stripe.read",
  ],
  commercialista: ["finance.read", "finance.export", "tax.read", "invoices.read"],
  customer: [],
};

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && (USER_ROLES as readonly string[]).includes(value);
}

export function isPermission(value: unknown): value is Permission {
  return typeof value === "string" && (PERMISSIONS as readonly string[]).includes(value);
}

export function isBackofficeRole(role: string): role is BackofficeRole {
  return (BACKOFFICE_ROLES as readonly string[]).includes(role);
}

export function isStaffRole(role: string): boolean {
  return (STAFF_ROLES as readonly string[]).includes(role);
}

export function isAdminRole(role: string): boolean {
  return (ADMIN_ROLES as readonly string[]).includes(role);
}

/** true, wenn die Rolle die Berechtigung hat. Unbekannte Rollen haben keine Rechte. */
export function can(role: string, permission: Permission): boolean {
  if (!isUserRole(role)) return false;
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** true, wenn die Rolle mindestens eine der Berechtigungen hat. */
export function canAny(role: string, permissions: readonly Permission[]): boolean {
  return permissions.some((p) => can(role, p));
}

export function permissionsFor(role: string): readonly Permission[] {
  return isUserRole(role) ? ROLE_PERMISSIONS[role] : [];
}

/**
 * Darf `actorRole` einem Konto mit `targetRole` die Rolle `nextRole` geben bzw. es verwalten?
 * Eigentuemer-Konten und die Vergabe der Rolle owner sind dem Eigentuemer vorbehalten.
 */
export function canAssignRole(actorRole: string, targetRole: UserRole | null, nextRole: UserRole): boolean {
  if (!can(actorRole, "users.manage")) return false;
  if ((nextRole === "owner" || targetRole === "owner") && !can(actorRole, "owners.manage")) return false;
  return true;
}
