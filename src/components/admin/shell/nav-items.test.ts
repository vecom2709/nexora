import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BACKOFFICE_ROLES, PERMISSIONS, can, type Permission } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { ADMIN_NAV_SECTIONS, activeAdminHref, adminNavEntryFor, adminNavForRole, canOpenAdminPath, canSeeAdminNavEntry, isActiveAdminPath, labelAdminNav, type AdminNavEntry } from "./nav-items";

type Tree = { [key: string]: string | Tree };
const messages = (locale: "de" | "it", ns: string) => JSON.parse(readFileSync(path.join(process.cwd(), "messages", "admin", locale, `${ns}.json`), "utf8")) as Tree;
const nav = (locale: "de" | "it") => messages(locale, "nav");

function lookup(tree: Tree, key: string): string | undefined {
  let node: string | Tree | undefined = tree;
  for (const part of key.split(".")) node = typeof node === "object" ? node[part] : undefined;
  return typeof node === "string" ? node : undefined;
}

const R = ADMIN_ROUTES;
const allItems = ADMIN_NAV_SECTIONS.flatMap((section) => section.items);
const hrefsFor = (role: string) => adminNavForRole(role).flatMap((section) => section.items.map((item) => item.href));
const required = (item: AdminNavEntry): readonly Permission[] => (item.permission === null ? [] : typeof item.permission === "string" ? [item.permission] : item.permission);
/** Alle Bereiche aus ADMIN_ROUTES ausser Anmeldung und Abmeldung. */
const ROUTE_HREFS = Object.entries(ADMIN_ROUTES)
  .filter(([key]) => key !== "login" && key !== "logout")
  .map(([, href]) => href);

describe("Navigation der Verwaltung", () => {
  it("fuehrt jeden Bereich genau einmal mit eindeutigem Schluessel", () => {
    expect(new Set(allItems.map((item) => item.href)).size).toBe(allItems.length);
    expect(new Set(allItems.map((item) => item.key)).size).toBe(allItems.length);
  });

  it("enthaelt jeden Bereich aus ADMIN_ROUTES und nur Pfade aus ADMIN_ROUTES", () => {
    const hrefs = allItems.map((item) => item.href);
    for (const href of ROUTE_HREFS) expect(hrefs, href).toContain(href);
    for (const href of hrefs) expect(ROUTE_HREFS, href).toContain(href);
  });

  it("verlinkt nur Seiten, die es unter src/app/admin/(panel) gibt (keine 404-Ziele)", () => {
    const panel = path.join(process.cwd(), "src", "app", "admin", "(panel)");
    for (const item of allItems) {
      const rel = item.href.replace(/^\/admin\/?/, "");
      expect(existsSync(path.join(panel, rel, "page.tsx")), item.href).toBe(true);
    }
  });

  it("verlangt nur bekannte Berechtigungen", () => {
    for (const item of allItems) for (const permission of required(item)) expect(PERMISSIONS).toContain(permission);
  });

  it("Eigentuemer sieht alles", () => {
    expect(hrefsFor("owner").sort()).toEqual(allItems.map((item) => item.href).sort());
  });

  it.each(BACKOFFICE_ROLES)("Rolle %s sieht nur Punkte, deren Berechtigung sie hat, und immer das Dashboard", (role) => {
    const visible = adminNavForRole(role).flatMap((section) => section.items);
    expect(visible.map((item) => item.href)).toContain(R.dashboard);
    for (const item of visible) if (item.permission !== null) expect(required(item).some((p) => can(role, p)), `${role} -> ${item.href}`).toBe(true);
    // Nichts Erlaubtes fehlt.
    for (const item of allItems) if (canSeeAdminNavEntry(role, item)) expect(visible).toContainEqual(item);
  });

  it("Kundenservice sieht Bestellungen, Kunden, Retouren, Service, FAQ und Bewertungen, aber keine Finanzen oder Systembereiche", () => {
    const hrefs = hrefsFor("support");
    expect(hrefs).toEqual(expect.arrayContaining([R.orders, R.shipping, R.customers, R.returns, R.service, R.faq, R.reviews]));
    for (const hidden of [R.finance, R.stripe, R.taxes, R.users, R.backups, R.control, R.system, R.statistics, R.reports]) {
      expect(hrefs).not.toContain(hidden);
    }
    expect(hrefsFor("staff")).toEqual(hrefs);
  });

  it("Commercialista sieht Finanzen, Bank, Belege, Auswertungen und Steuern (lesend)", () => {
    expect(hrefsFor("commercialista").sort()).toEqual([R.dashboard, R.bank, R.finance, R.invoices, R.reports, R.taxes].sort());
  });

  it("Buchhaltung sieht Stripe, Steuern, Auswertungen und Bestellungen (orders.read), aber weder Produkte, Benutzer, Rabatte noch Einstellungen", () => {
    const hrefs = hrefsFor("accounting");
    expect(hrefs).toEqual(expect.arrayContaining([R.stripe, R.taxes, R.expenses, R.reports, R.statistics, R.bank, R.finance, R.orders, R.shipping]));
    for (const hidden of [R.products, R.users, R.discounts, R.settings, R.suppliers, R.purchaseOrders]) expect(hrefs).not.toContain(hidden);
  });

  it("Berechtigungen entsprechen der Pruefung der Seiten", () => {
    const byHref = new Map(allItems.map((item) => [item.href, item]));
    expect(byHref.get(R.errors)?.permission).toBe("system.read");
    expect(byHref.get(R.system)?.permission).toBe("system.read");
    expect(byHref.get(R.backups)?.permission).toBe("backups.manage");
    expect(byHref.get(R.security)?.permission).toBe("users.manage");
    expect(byHref.get(R.setup)?.permission).toBe("settings.write");
    expect(byHref.get(R.finder)?.permission).toBe("products.read");
    expect(byHref.get(R.pricing)?.permission).toBe("products.read");
    expect(byHref.get(R.reviews)?.permission).toBe("service.read");
    expect(byHref.get(R.control)?.permission).toBe("control.read");
    expect(byHref.get(R.stripe)?.permission).toBe("stripe.read");
    expect(byHref.get(R.bank)?.permission).toBe("finance.read");
    expect(byHref.get(R.statistics)?.permission).toBe("reports.read");
    expect(byHref.get(R.reports)?.permission).toEqual(["reports.read", "finance.read"]);
    expect(byHref.get(R.orders)?.permission).toBe("orders.read");
    expect(byHref.get(R.shipping)?.permission).toBe("orders.read");
    expect(byHref.get(R.discounts)?.permission).toBe("marketing.read");
    expect(byHref.get(R.suppliers)?.permission).toBe("suppliers.read");
    expect(byHref.get(R.purchaseOrders)?.permission).toBe("suppliers.read");
    expect(byHref.get(R.settings)?.permission).toBe("settings.write");
    // Keine Sonderregel mehr: jede Seite prueft ihre Berechtigung aus der Matrix.
    expect(allItems.some((item) => "staffOnly" in item)).toBe(false);
  });

  it("Kunden und unbekannte Rollen sehen nichts", () => {
    expect(adminNavForRole("customer")).toEqual([]);
    expect(adminNavForRole("hacker")).toEqual([]);
  });

  it("laesst leere Gruppen weg", () => {
    for (const role of BACKOFFICE_ROLES) for (const section of adminNavForRole(role)) expect(section.items.length).toBeGreaterThan(0);
  });

  it("markiert den aktiven Bereich ohne Verwechslung aehnlicher Pfade", () => {
    expect(isActiveAdminPath("/admin", R.dashboard)).toBe(true);
    expect(isActiveAdminPath("/admin/control", R.dashboard)).toBe(false);
    expect(isActiveAdminPath("/admin/control/events", R.control)).toBe(true);
    expect(isActiveAdminPath("/admin/service", R.security)).toBe(false);
  });

  it("markiert unter verschachtelten Punkten nur den genauesten", () => {
    const hrefs = allItems.map((item) => item.href);
    expect(activeAdminHref("/admin/errors/system", hrefs)).toBe(R.system);
    expect(activeAdminHref("/admin/errors", hrefs)).toBe(R.errors);
    expect(activeAdminHref("/admin/service/faq/123", hrefs)).toBe(R.faq);
    expect(activeAdminHref("/admin/service/abc", hrefs)).toBe(R.service);
    expect(activeAdminHref("/admin", hrefs)).toBe(R.dashboard);
    expect(activeAdminHref("/admin/unbekannt", hrefs)).toBeNull();
  });
});

describe("Beschriftung (Admin-Namensraeume nav und common)", () => {
  it.each(["de", "it"] as const)("%s: jede Gruppe und jeder Punkt hat einen Text", (locale) => {
    const tree = nav(locale);
    const common = messages(locale, "common");
    for (const section of ADMIN_NAV_SECTIONS) {
      if (section.key !== "overview") expect(lookup(tree, `groups.${section.key}`), section.key).toBeTruthy();
      for (const item of section.items) {
        if (item.commonKey) expect(lookup(common, item.commonKey), item.commonKey).toBeTruthy();
        else expect(lookup(tree, `items.${item.key}`), item.key).toBeTruthy();
      }
    }
    for (const key of ["label", "shell.skipToContent", "shell.openMenu", "shell.closeMenu", "shell.logout", "shell.theme.label", "shell.locale.switchTo", "shell.noAccess"]) {
      expect(lookup(tree, key), key).toBeTruthy();
    }
  });

  it("nutzt die geforderten deutschen Bezeichnungen", () => {
    const de = nav("de");
    const common = messages("de", "common");
    const labels = labelAdminNav(ADMIN_NAV_SECTIONS, (key) => lookup(de, key) ?? key, (key) => lookup(common, key) ?? key).flatMap((group) => group.items.map((item) => item.label));
    expect(labels).toEqual(
      expect.arrayContaining([
        "Dashboard",
        "Bestellungen",
        "Kunden",
        "Produkte",
        "Produktfinder",
        "Preisregeln",
        "Kategorien",
        "Lieferanten",
        "Einkauf",
        "Versand",
        "Retouren",
        "Kundenservice",
        "FAQ",
        "Bewertungen",
        "Zahlungen / Stripe",
        "Bank",
        "Finanzen",
        "Rechnungen",
        "Steuern",
        "Marketing",
        "Statistiken",
        "Control Center",
        "Automatisierung",
        "Benutzer",
        "Einstellungen",
        "Sicherheit",
        "Backups",
        "Fehlerprotokolle",
        "Systemstatus",
        "Einrichtung",
      ]),
    );
  });

  it("die Ueberblick-Gruppe bleibt ohne Titel, alle anderen sind betitelt", () => {
    const groups = labelAdminNav(ADMIN_NAV_SECTIONS, (key) => key);
    expect(groups[0]?.title).toBeNull();
    expect(groups.slice(1).every((group) => group.title !== null)).toBe(true);
  });
});

describe("Links auf Verwaltungsseiten", () => {
  it("ordnet Pfade mit Abfrage und Unterseiten ihrem Bereich zu", () => {
    expect(adminNavEntryFor("/admin/purchase-orders?status=pending")?.key).toBe("purchaseOrders");
    expect(adminNavEntryFor("/admin/settings/reserves")?.key).toBe("settings");
    expect(adminNavEntryFor("/admin/errors/system#jobs")?.key).toBe("system");
    expect(adminNavEntryFor("/irgendwo")).toBeNull();
  });

  it("erlaubt Links nur, wenn die Rolle den Bereich oeffnen darf", () => {
    expect(canOpenAdminPath("owner", "/admin/control")).toBe(true);
    expect(canOpenAdminPath("accounting", "/admin/control")).toBe(false);
    expect(canOpenAdminPath("accounting", "/admin/stripe")).toBe(true);
    expect(canOpenAdminPath("accounting", "/admin/purchase-orders?status=pending")).toBe(false);
    expect(canOpenAdminPath("accounting", "/admin/orders?status=paid")).toBe(true);
    expect(canOpenAdminPath("commercialista", "/admin/bank")).toBe(true);
    expect(canOpenAdminPath("commercialista", "/admin/statistics")).toBe(false);
    expect(canOpenAdminPath("support", "/admin/settings")).toBe(false);
    expect(canOpenAdminPath("owner", "/admin/gibt-es-nicht")).toBe(false);
    expect(canOpenAdminPath("customer", "/admin")).toBe(false);
  });
});
