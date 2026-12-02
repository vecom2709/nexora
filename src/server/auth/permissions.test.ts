import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

const h = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  headers: new Map<string, string>(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (h.jar.has(name) ? { name, value: h.jar.get(name) } : undefined),
    set: (name: string, value: string) => {
      h.jar.set(name, value);
    },
    delete: (name: string) => {
      h.jar.delete(name);
    },
  }),
  headers: async () => ({ get: (name: string) => h.headers.get(name.toLowerCase()) ?? null }),
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));

vi.mock("@/server/jobs", () => ({ enqueueJob: async () => undefined }));

import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { auditLog, users } from "@/db/schema";
import {
  ADMIN_ROLES,
  BACKOFFICE_ROLES,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  STAFF_ROLES,
  USER_ROLES,
  can,
  canAny,
  canAssignRole,
  isBackofficeRole,
  type Permission,
  type UserRole,
} from "@/lib/permissions";
import { DomainError } from "@/server/contracts";
import {
  createStaffUser,
  deactivateUser,
  eraseUser,
  hashPassword,
  login,
  reactivateUser,
  requireAdmin,
  requireAnyPermission,
  requireBackoffice,
  requirePermission,
  requirePermissionOrRedirect,
  requireStaff,
  setAdminLocale,
  setUserRole,
} from "./index";

let db: Db;
let seq = 0;

async function failure(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof DomainError) return err;
    throw err;
  }
  throw new Error("Erwarteter DomainError blieb aus.");
}

async function createUser(role: UserRole) {
  seq += 1;
  const email = `rolle${seq}@example.com`;
  const password = `ein-sicheres-passwort-${seq}`;
  const row = (await db.insert(users).values({ email, passwordHash: await hashPassword(password), role, name: `Person ${seq}` }).returning())[0];
  if (!row) throw new Error("Benutzer nicht angelegt.");
  return { id: row.id, email, password };
}

async function loginAs(role: UserRole) {
  const user = await createUser(role);
  h.jar.clear();
  seq += 1;
  await login(user.email, user.password, { ip: `10.20.${seq % 250}.1` });
  return user;
}

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
});

beforeEach(() => {
  h.jar.clear();
  h.headers.clear();
});

describe("Berechtigungsmatrix", () => {
  it("kennt jede Rolle und nur gueltige Berechtigungen", () => {
    expect(Object.keys(ROLE_PERMISSIONS).sort()).toEqual([...USER_ROLES].sort());
    for (const role of USER_ROLES) {
      for (const permission of ROLE_PERMISSIONS[role]) expect(PERMISSIONS).toContain(permission);
      expect(new Set(ROLE_PERMISSIONS[role]).size).toBe(ROLE_PERMISSIONS[role].length);
    }
    // Alle im Auftrag genannten Berechtigungen existieren.
    const required: Permission[] = [
      "orders.read", "orders.write", "refunds.create", "products.read", "products.write", "products.publish",
      "suppliers.write", "purchase_orders.send", "finance.read", "finance.write", "finance.export", "tax.read",
      "tax.prepare", "service.read", "service.write", "marketing.write", "control.write", "control.killswitch",
      "users.manage", "settings.write", "system.read", "system.write", "backups.manage", "stripe.read",
    ];
    for (const permission of required) expect(PERMISSIONS).toContain(permission);
  });

  it("owner hat alles, admin alles ausser Eigentuemer verwalten", () => {
    for (const permission of PERMISSIONS) expect(can("owner", permission)).toBe(true);
    for (const permission of PERMISSIONS) expect(can("admin", permission)).toBe(permission !== "owners.manage");
  });

  it("Kundenservice (support und staff): Bestellungen lesen und pflegen, Kundenservice, Kunden lesen – keine Erstattungen", () => {
    for (const role of ["support", "staff"] as const) {
      expect(can(role, "orders.read")).toBe(true);
      expect(can(role, "service.read")).toBe(true);
      expect(can(role, "service.write")).toBe(true);
      expect(can(role, "customers.read")).toBe(true);
      expect(can(role, "orders.write")).toBe(true);
      expect(can(role, "refunds.create")).toBe(false);
      expect(can(role, "finance.read")).toBe(false);
      expect(can(role, "users.manage")).toBe(false);
    }
    expect(ROLE_PERMISSIONS.staff).toEqual(ROLE_PERMISSIONS.support);
  });

  it("Buchhaltung: Finanzen, Steuern, Belege, Ausgaben, Auswertungen, Stripe; Bestellungen nur lesen", () => {
    const allowed: Permission[] = [
      "finance.read", "finance.write", "finance.export", "tax.read", "tax.prepare", "invoices.read", "invoices.write",
      "expenses.read", "expenses.write", "reports.read", "stripe.read", "orders.read",
    ];
    expect([...ROLE_PERMISSIONS.accounting].sort()).toEqual([...allowed].sort());
    expect(can("accounting", "orders.write")).toBe(false);
    expect(can("accounting", "settings.write")).toBe(false);
  });

  it("Commercialista: nur lesend plus Export", () => {
    expect([...ROLE_PERMISSIONS.commercialista].sort()).toEqual(["finance.export", "finance.read", "invoices.read", "tax.read"]);
    for (const permission of PERMISSIONS) {
      if (permission.endsWith(".write") || permission === "tax.prepare") expect(can("commercialista", permission)).toBe(false);
    }
  });

  it("Kunden und unbekannte Rollen haben keine Rechte", () => {
    for (const permission of PERMISSIONS) {
      expect(can("customer", permission)).toBe(false);
      expect(can("hacker", permission)).toBe(false);
    }
    expect(canAny("customer", ["orders.read", "finance.read"])).toBe(false);
    expect(canAny("accounting", ["orders.write", "finance.read"])).toBe(true);
  });

  it("Rollengruppen: requireStaff ohne Buchhaltung/Commercialista, requireAdmin = owner|admin", () => {
    expect([...STAFF_ROLES].sort()).toEqual(["admin", "owner", "staff", "support"]);
    expect([...ADMIN_ROLES].sort()).toEqual(["admin", "owner"]);
    expect(BACKOFFICE_ROLES).not.toContain("customer");
    expect(isBackofficeRole("commercialista")).toBe(true);
    expect(isBackofficeRole("customer")).toBe(false);
  });

  it("die Rolle owner vergibt und verwaltet nur der Eigentuemer", () => {
    expect(canAssignRole("owner", "admin", "owner")).toBe(true);
    expect(canAssignRole("admin", "staff", "owner")).toBe(false);
    expect(canAssignRole("admin", "owner", "admin")).toBe(false);
    expect(canAssignRole("admin", "staff", "accounting")).toBe(true);
    expect(canAssignRole("accounting", "staff", "support")).toBe(false);
  });
});

describe("requirePermission und Rollenpruefung", () => {
  it("ohne Sitzung unauthenticated, ohne Berechtigung forbidden mit Angabe der Berechtigung", async () => {
    expect((await failure(requirePermission("finance.read"))).code).toBe("unauthenticated");
    await loginAs("support");
    const err = await failure(requirePermission("finance.read"));
    expect(err.code).toBe("forbidden");
    expect(err.details).toMatchObject({ permission: "finance.read" });
    expect((await requirePermission("service.write")).role).toBe("support");
  });

  it("Buchhaltung besteht requireStaff nicht, wohl aber requirePermission und requireBackoffice", async () => {
    await loginAs("accounting");
    expect((await failure(requireStaff())).code).toBe("forbidden");
    expect((await failure(requireAdmin())).code).toBe("forbidden");
    expect((await requireBackoffice()).role).toBe("accounting");
    expect((await requirePermission("finance.write")).role).toBe("accounting");
    expect((await requireAnyPermission(["orders.write", "tax.prepare"])).role).toBe("accounting");
    expect((await failure(requireAnyPermission(["orders.write", "users.manage"]))).code).toBe("forbidden");
  });

  it("Commercialista liest, schreibt aber nicht", async () => {
    await loginAs("commercialista");
    expect((await requirePermission("tax.read")).role).toBe("commercialista");
    expect((await failure(requirePermission("finance.write"))).code).toBe("forbidden");
    expect((await failure(requireStaff())).code).toBe("forbidden");
  });

  it("owner besteht requireStaff und requireAdmin; Kunden bestehen requireBackoffice nicht", async () => {
    await loginAs("owner");
    expect((await requireStaff()).role).toBe("owner");
    expect((await requireAdmin()).role).toBe("owner");
    expect((await requirePermission("owners.manage")).role).toBe("owner");
    await loginAs("customer");
    expect((await failure(requireBackoffice())).code).toBe("forbidden");
  });

  it("requirePermissionOrRedirect leitet ohne Sitzung zur Anmeldung um", async () => {
    await expect(requirePermissionOrRedirect("finance.read", { loginPath: "/admin/login" })).rejects.toThrow("REDIRECT:/admin/login");
  });
});

describe("Benutzerverwaltung mit Eigentuemer", () => {
  it("nur der Eigentuemer vergibt die Rolle owner und verwaltet Eigentuemer; der letzte Eigentuemer bleibt geschuetzt", async () => {
    // Saubere Ausgangslage: keine weiteren Eigentuemer/Administratoren aus anderen Tests.
    await db.update(users).set({ role: "support" }).where(eq(users.role, "owner"));
    await db.update(users).set({ role: "support" }).where(eq(users.role, "admin"));

    const owner = await loginAs("owner");
    // Der einzige Eigentuemer kann sich nicht herabstufen lassen, deaktivieren oder loeschen.
    expect((await failure(deactivateUser(owner.id))).code).toBe("last_owner");
    expect((await failure(eraseUser(owner.id))).code).toBe("last_owner");

    const admin = await createStaffUser({ email: "neu-admin@example.com", password: "admin-passwort-123", role: "admin" });
    const accountant = await createStaffUser({ email: "buchhaltung@example.com", password: "buchhaltung-passwort-1", role: "accounting" });
    expect(accountant.role).toBe("accounting");
    expect((await failure(setUserRole(owner.id, "admin"))).code).toBe("last_owner");

    // Ein Administrator darf keine Eigentuemer ernennen oder verwalten.
    h.jar.clear();
    await login("neu-admin@example.com", "admin-passwort-123", { ip: "10.30.0.1" });
    expect((await failure(setUserRole(accountant.id, "owner"))).code).toBe("forbidden");
    expect((await failure(setUserRole(owner.id, "staff"))).code).toBe("forbidden");
    expect((await failure(deactivateUser(owner.id))).code).toBe("forbidden");
    expect((await failure(createStaffUser({ email: "zweiter-owner@example.com", password: "owner-passwort-1234", role: "owner" }))).code).toBe("forbidden");
    // Andere Rollen vergibt der Administrator.
    expect((await setUserRole(accountant.id, "commercialista")).role).toBe("commercialista");

    // Der Eigentuemer ernennt einen zweiten Eigentuemer; danach darf der erste herabgestuft werden.
    h.jar.clear();
    await login(owner.email, owner.password, { ip: "10.30.0.2" });
    const second = await setUserRole(admin.id, "owner");
    expect(second.role).toBe("owner");
    await reactivateUser(admin.id);
    const demoted = await setUserRole(owner.id, "admin");
    expect(demoted.role).toBe("admin");

    const actions = (await db.select().from(auditLog).where(eq(auditLog.action, "user.role_changed"))).map((a) => a.data);
    expect(actions).toEqual(expect.arrayContaining([expect.objectContaining({ from: "admin", to: "owner" })]));
  });
});

describe("Verwaltungssprache", () => {
  it("speichert admin_locale am Konto, setzt das Cookie und protokolliert", async () => {
    expect((await failure(setAdminLocale("it"))).code).toBe("unauthenticated");
    const user = await loginAs("accounting");
    const updated = await setAdminLocale("it");
    expect(updated.adminLocale).toBe("it");
    expect(h.jar.get("admin_locale")).toBe("it");
    const row = (await db.select().from(users).where(eq(users.id, user.id)))[0];
    expect(row?.adminLocale).toBe("it");
    const audit = await db.select().from(auditLog).where(eq(auditLog.action, "user.admin_locale_changed"));
    expect(audit.some((a) => a.entityId === user.id)).toBe(true);
    expect((await failure(setAdminLocale("fr" as never))).code).toBe("invalid_input");
    await loginAs("customer");
    expect((await failure(setAdminLocale("de"))).code).toBe("forbidden");
  });
});
