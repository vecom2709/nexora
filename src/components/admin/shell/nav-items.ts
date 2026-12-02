import { can, type Permission } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";

/**
 * Navigation der Verwaltung (rein, auch im Client nutzbar).
 *
 * Jeder Punkt nennt die Berechtigung, die seine Seite verlangt; adminNavForRole() blendet alles aus, was die
 * Rolle nicht darf (can() aus "@/lib/permissions"). Die verbindliche Pruefung macht weiterhin jede Seite selbst.
 * Verlinkt werden nur Seiten, die unter src/app/admin/(panel) existieren (Test in nav-items.test.ts).
 * Beschriftungen kommen aus dem Admin-Namensraum "nav" (messages/admin/{de,it}/nav.json):
 * Gruppen unter "groups.<key>", Punkte unter "items.<key>". Punkte mit `commonKey` nehmen ihren Text aus dem
 * Namensraum "common" (z. B. "nav.reviews").
 */

/** Schluessel der Icons; die Zuordnung zu Komponenten liegt in admin-nav.tsx. */
export type AdminNavIcon =
  | "dashboard"
  | "statistics"
  | "orders"
  | "customers"
  | "returns"
  | "service"
  | "faq"
  | "reviews"
  | "discounts"
  | "products"
  | "finder"
  | "pricing"
  | "categories"
  | "suppliers"
  | "purchaseOrders"
  | "shipping"
  | "stripe"
  | "bank"
  | "finance"
  | "invoices"
  | "expenses"
  | "reports"
  | "taxes"
  | "marketing"
  | "control"
  | "automation"
  | "users"
  | "settings"
  | "security"
  | "backups"
  | "errors"
  | "system"
  | "auditLog"
  | "setup";

export type AdminNavGroupKey = "overview" | "sales" | "catalog" | "procurement" | "finance" | "growth" | "control" | "system";

export type AdminNavEntry = {
  /** i18n-Schluessel unter "items." und zugleich Icon-Schluessel. */
  key: AdminNavIcon;
  href: string;
  /**
   * Benoetigte Berechtigung; eine Liste bedeutet "mindestens eine davon" (wie die Seite sie prueft).
   * null = jede Backoffice-Rolle (Einstieg).
   */
  permission: Permission | readonly Permission[] | null;
  /** Text aus dem Namensraum "common" statt "nav" (Schluessel ohne Praefix, z. B. "nav.reviews"). */
  commonKey?: string;
};

export type AdminNavSection = { key: AdminNavGroupKey; items: readonly AdminNavEntry[] };

const R = ADMIN_ROUTES;

/** Alle Bereiche, nach Arbeitsablauf gruppiert. Berechtigungen entsprechen der Pruefung der jeweiligen Seite. */
export const ADMIN_NAV_SECTIONS: readonly AdminNavSection[] = [
  {
    key: "overview",
    items: [
      { key: "dashboard", href: R.dashboard, permission: null },
      { key: "statistics", href: R.statistics, permission: "reports.read" },
    ],
  },
  {
    key: "sales",
    items: [
      { key: "orders", href: R.orders, permission: "orders.read" },
      { key: "customers", href: R.customers, permission: "customers.read" },
      { key: "returns", href: R.returns, permission: "service.read" },
      { key: "service", href: R.service, permission: "service.read" },
      { key: "faq", href: R.faq, permission: "service.read", commonKey: "nav.faq" },
      { key: "reviews", href: R.reviews, permission: "service.read", commonKey: "nav.reviews" },
    ],
  },
  {
    key: "catalog",
    items: [
      { key: "products", href: R.products, permission: "products.read" },
      { key: "finder", href: R.finder, permission: "products.read" },
      { key: "pricing", href: R.pricing, permission: "products.read" },
      { key: "categories", href: R.categories, permission: "products.read" },
    ],
  },
  {
    key: "procurement",
    items: [
      { key: "suppliers", href: R.suppliers, permission: "suppliers.read" },
      { key: "purchaseOrders", href: R.purchaseOrders, permission: "suppliers.read" },
      { key: "shipping", href: R.shipping, permission: "orders.read" },
    ],
  },
  {
    key: "finance",
    items: [
      { key: "stripe", href: R.stripe, permission: "stripe.read" },
      { key: "bank", href: R.bank, permission: "finance.read" },
      { key: "finance", href: R.finance, permission: "finance.read" },
      { key: "invoices", href: R.invoices, permission: "invoices.read" },
      { key: "expenses", href: R.expenses, permission: "expenses.read" },
      { key: "reports", href: R.reports, permission: ["reports.read", "finance.read"] },
      { key: "taxes", href: R.taxes, permission: "tax.read" },
    ],
  },
  {
    key: "growth",
    items: [
      { key: "marketing", href: R.marketing, permission: "marketing.read" },
      { key: "discounts", href: R.discounts, permission: "marketing.read" },
    ],
  },
  {
    key: "control",
    items: [
      { key: "control", href: R.control, permission: "control.read" },
      { key: "automation", href: R.automation, permission: "system.read" },
    ],
  },
  {
    key: "system",
    items: [
      { key: "users", href: R.users, permission: "users.manage" },
      { key: "settings", href: R.settings, permission: "settings.write" },
      { key: "security", href: R.security, permission: "users.manage" },
      { key: "backups", href: R.backups, permission: "backups.manage" },
      { key: "errors", href: R.errors, permission: "system.read" },
      { key: "system", href: R.system, permission: "system.read", commonKey: "nav.system" },
      { key: "auditLog", href: R.auditLog, permission: "audit.read" },
      { key: "setup", href: R.setup, permission: "settings.write" },
    ],
  },
];

/** true, wenn die Rolle den Navigationspunkt sehen darf (gleiche Regel wie die Seite). Unbekannte Rollen nie. */
export function canSeeAdminNavEntry(role: string, item: AdminNavEntry): boolean {
  if (item.permission === null) return hasAnyPermission(role);
  const required: readonly Permission[] = typeof item.permission === "string" ? [item.permission] : item.permission;
  return required.some((permission) => can(role, permission));
}

/** Navigation fuer eine Rolle: nur erlaubte Punkte, leere Gruppen entfallen. Unbekannte Rollen sehen nichts. */
export function adminNavForRole(role: string, sections: readonly AdminNavSection[] = ADMIN_NAV_SECTIONS): AdminNavSection[] {
  return sections
    .map((section) => ({ key: section.key, items: section.items.filter((item) => canSeeAdminNavEntry(role, item)) }))
    .filter((section) => section.items.length > 0);
}

/** Einstieg (Dashboard) nur fuer Rollen mit mindestens einer Verwaltungsberechtigung (nicht fuer Kunden). */
function hasAnyPermission(role: string): boolean {
  return ADMIN_NAV_SECTIONS.some((section) => section.items.some((item) => item.permission !== null && canSeeAdminNavEntry(role, item)));
}

/** Fertig beschriftete Navigation (serialisierbar, fuer die Client-Komponente AdminNav). */
export type AdminNavGroupView = { key: AdminNavGroupKey; title: string | null; items: { href: string; label: string; icon: AdminNavIcon }[] };

/** Text eines Punktes: `t` uebersetzt den Namensraum "nav", `common` den Namensraum "common". */
export function adminNavItemLabel(item: AdminNavEntry, t: (key: string) => string, common: (key: string) => string = t): string {
  return item.commonKey ? common(item.commonKey) : t(`items.${item.key}`);
}

/**
 * Beschriftet die Navigation; `t` ist ein Uebersetzer des Namensraums "nav", `common` einer des Namensraums "common"
 * (fuer Punkte mit commonKey). Die Gruppe "overview" bleibt ohne Titel.
 */
export function labelAdminNav(sections: readonly AdminNavSection[], t: (key: string) => string, common: (key: string) => string = t): AdminNavGroupView[] {
  return sections.map((section) => ({
    key: section.key,
    title: section.key === "overview" ? null : t(`groups.${section.key}`),
    items: section.items.map((item) => ({ href: item.href, label: adminNavItemLabel(item, t, common), icon: item.key })),
  }));
}

/** true, wenn `pathname` zu diesem Navigationspunkt gehoert (die Uebersicht nur bei exakter Uebereinstimmung). */
export function isActiveAdminPath(pathname: string, href: string): boolean {
  const current = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (href === ADMIN_ROUTES.dashboard) return current === href;
  return current === href || current.startsWith(`${href}/`);
}

/**
 * Der eine aktive Punkt unter mehreren: der laengste passende Pfad. So markiert "/admin/errors/system" nur den
 * Systemstatus und nicht zusaetzlich das Fehlerprotokoll, "/admin/service/faq" nur die FAQ.
 */
export function activeAdminHref(pathname: string, hrefs: readonly string[]): string | null {
  let best: string | null = null;
  for (const href of hrefs) if (isActiveAdminPath(pathname, href) && (best === null || href.length > best.length)) best = href;
  return best;
}

/** Navigationspunkt, zu dem ein Verwaltungspfad gehoert (Abfrage und Anker werden ignoriert); null = unbekannter Pfad. */
export function adminNavEntryFor(href: string): AdminNavEntry | null {
  const pathname = href.split(/[?#]/)[0] ?? "";
  const items = ADMIN_NAV_SECTIONS.flatMap((section) => section.items);
  const match = activeAdminHref(pathname, items.map((item) => item.href));
  return items.find((item) => item.href === match) ?? null;
}

/**
 * Darf die Rolle diesen Verwaltungspfad oeffnen? Massgeblich ist der Navigationspunkt des Bereichs. Unbekannte Pfade
 * gelten als nicht erlaubt, damit Links nie auf eine Fehlerseite fuehren.
 */
export function canOpenAdminPath(role: string, href: string): boolean {
  const entry = adminNavEntryFor(href);
  return entry !== null && canSeeAdminNavEntry(role, entry);
}
