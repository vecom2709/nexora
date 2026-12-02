import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";

const h = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  cookieOptions: new Map<string, unknown>(),
  headers: new Map<string, string>(),
  jobs: [] as { type: string; payload: Record<string, unknown>; viaTx: boolean }[],
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (h.jar.has(name) ? { name, value: h.jar.get(name) } : undefined),
    set: (name: string, value: string, options: unknown) => {
      h.jar.set(name, value);
      h.cookieOptions.set(name, options);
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

vi.mock("@/server/jobs", () => ({
  enqueueJob: async (type: string, payload: Record<string, unknown>, opts?: { tx?: unknown }) => {
    h.jobs.push({ type, payload, viaTx: opts?.tx !== undefined });
  },
}));

import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { addresses, auditLog, authTokens, gdprRequests, invoices, orderItems, orders, rateLimits, sessions, users } from "@/db/schema";
import { DomainError } from "@/server/contracts";
import {
  audit,
  beginTotpEnrollment,
  changePassword,
  cleanupExpiredAuthData,
  confirmTotpEnrollment,
  createAddress,
  createStaffUser,
  deactivateUser,
  deleteAddress,
  disableTotp,
  eraseUser,
  exportUserData,
  getCurrentUser,
  hashPassword,
  hashToken,
  listAddresses,
  listSessions,
  listUsers,
  login,
  logout,
  logoutAll,
  rateLimit,
  reactivateUser,
  register,
  requestErasure,
  requestPasswordReset,
  requireAdmin,
  requireStaff,
  requireStaffOrRedirect,
  requireUser,
  requireUserOrRedirect,
  resetPassword,
  setDefaultAddress,
  setUserRole,
  updateAddress,
  updateProfile,
  verifyEmail,
  verifyTotp,
} from "./index";
import { DEACTIVATED_UNTIL } from "./shared";
import { totpCode } from "./totp";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const COOKIE = "session";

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

function nextIp(): string {
  seq += 1;
  return `10.${Math.floor(seq / 250) % 250}.${seq % 250}.7`;
}

async function createUser(opts: { role?: "customer" | "staff" | "admin"; password?: string; email?: string } = {}) {
  seq += 1;
  const email = opts.email ?? `user${seq}@example.com`;
  const password = opts.password ?? "richtiges-passwort-1";
  const row = (await db.insert(users).values({ email, passwordHash: await hashPassword(password), role: opts.role ?? "customer", name: "Test Person" }).returning())[0];
  if (!row) throw new Error("Benutzer nicht angelegt.");
  return { id: row.id, email, password };
}

/** Simuliert einen frischen Browser: ohne Cookie, damit die Anmeldung keine bestehende Sitzung ersetzt. */
function freshBrowser(): void {
  h.jar.clear();
}

function advance(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

function lastJobUrl(template: string): URL {
  const job = [...h.jobs].reverse().find((j) => j.type === "email.send" && j.payload.template === template);
  if (!job) throw new Error(`Kein Job fuer ${template}.`);
  return new URL(String((job.payload.data as { url: string }).url));
}

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  h.jar.clear();
  h.cookieOptions.clear();
  h.headers.clear();
  h.jobs.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("Anmeldung und Sitzungen", () => {
  it("meldet an, setzt das Cookie und speichert nur den Hash des Tokens", async () => {
    const u = await createUser();
    const result = await login(u.email.toUpperCase(), u.password, { ip: nextIp(), userAgent: "Vitest" });
    expect(result.mfaRequired).toBe(false);
    expect(result.user).toMatchObject({ id: u.id, role: "customer", mfaEnabled: false, mfaVerified: true });

    const token = h.jar.get(COOKIE);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(h.cookieOptions.get(COOKIE)).toMatchObject({ httpOnly: true, secure: false, sameSite: "lax", path: "/" });
    const rows = await db.select().from(sessions).where(eq(sessions.userId, u.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).toBe(hashToken(token ?? ""));
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(rows[0]?.userAgent).toBe("Vitest");

    expect(await getCurrentUser()).toMatchObject({ id: u.id, email: u.email });
    expect((await requireUser()).id).toBe(u.id);
    expect((await failure(requireStaff())).code).toBe("forbidden");
  });

  it("unterscheidet unbekannte E-Mail und falsches Passwort nicht", async () => {
    const u = await createUser();
    const unknown = await failure(login("niemand@example.com", "irgendein-passwort", { ip: nextIp() }));
    const wrong = await failure(login(u.email, "falsches-passwort-1", { ip: nextIp() }));
    const malformed = await failure(login("keine-adresse", "x", { ip: nextIp() }));
    expect(unknown.code).toBe("invalid_credentials");
    expect(wrong.code).toBe("invalid_credentials");
    expect(malformed.code).toBe("invalid_credentials");
    expect(wrong.message).toBe(unknown.message);
    expect(wrong.details).toEqual(unknown.details);
    expect(h.jar.has(COOKIE)).toBe(false);
    expect(await getCurrentUser()).toBeNull();
    expect((await failure(requireUser())).code).toBe("unauthenticated");
  });

  it("sperrt das Konto nach 8 Fehlversuchen fuer 15 Minuten", async () => {
    const u = await createUser();
    const ip = nextIp();
    for (let i = 0; i < 7; i++) expect((await failure(login(u.email, "falsch-falsch-1", { ip }))).code).toBe("invalid_credentials");
    let row = (await db.select().from(users).where(eq(users.id, u.id)))[0];
    expect(row?.failedLogins).toBe(7);
    expect(row?.lockedUntil).toBeNull();

    await failure(login(u.email, "falsch-falsch-1", { ip }));
    row = (await db.select().from(users).where(eq(users.id, u.id)))[0];
    expect(row?.lockedUntil?.getTime()).toBe(Date.now() + 15 * MINUTE);

    // Waehrend der Sperre scheitert auch das richtige Passwort - mit derselben Meldung.
    const locked = await failure(login(u.email, u.password, { ip }));
    expect(locked.code).toBe("invalid_credentials");
    expect(h.jar.has(COOKIE)).toBe(false);

    advance(15 * MINUTE - 1000);
    expect((await failure(login(u.email, u.password, { ip }))).code).toBe("invalid_credentials");
    advance(2000);
    expect((await login(u.email, u.password, { ip })).user.id).toBe(u.id);
    row = (await db.select().from(users).where(eq(users.id, u.id)))[0];
    expect(row?.failedLogins).toBe(0);
    expect(row?.lockedUntil).toBeNull();
    const actions = (await db.select().from(auditLog).where(eq(auditLog.entityId, u.id))).map((a) => a.action);
    expect(actions).toContain("auth.account_locked");
  });

  it("setzt den Fehlversuchszaehler nach erfolgreicher Anmeldung zurueck", async () => {
    const u = await createUser();
    const ip = nextIp();
    for (let i = 0; i < 5; i++) await failure(login(u.email, "falsch-falsch-1", { ip }));
    await login(u.email, u.password, { ip });
    for (let i = 0; i < 5; i++) await failure(login(u.email, "falsch-falsch-1", { ip }));
    const row = (await db.select().from(users).where(eq(users.id, u.id)))[0];
    expect(row?.failedLogins).toBe(5);
    expect(row?.lockedUntil).toBeNull();
  });

  it("Lockout-DoS: eine fremde Adresse sperrt den Inhaber nicht aus, wohl aber sich selbst", async () => {
    const u = await createUser();
    const attacker = nextIp();
    const owner = nextIp();
    const guesser = nextIp();
    for (let i = 0; i < 8; i++) expect((await failure(login(u.email, "falsch-falsch-1", { ip: attacker }))).code).toBe("invalid_credentials");
    const lockedUntil = (await db.select().from(users).where(eq(users.id, u.id)))[0]?.lockedUntil;
    expect(lockedUntil?.getTime()).toBe(Date.now() + 15 * MINUTE);

    // Angreifer-Adresse: auch das richtige Passwort wird waehrend der Sperre abgelehnt.
    expect((await failure(login(u.email, u.password, { ip: attacker }))).code).toBe("invalid_credentials");
    // Eine Adresse, die waehrend der Sperre einmal raet, ist danach ebenfalls ausgeschlossen.
    expect((await failure(login(u.email, "noch-ein-versuch-1", { ip: guesser }))).code).toBe("invalid_credentials");
    expect((await failure(login(u.email, u.password, { ip: guesser }))).code).toBe("invalid_credentials");
    expect(h.jar.has(COOKIE)).toBe(false);

    // Der Inhaber von einer bisher unauffaelligen Adresse kommt mit dem richtigen Passwort hinein ...
    const result = await login(u.email, u.password, { ip: owner });
    expect(result.user.id).toBe(u.id);
    expect(h.jar.has(COOKIE)).toBe(true);
    // ... und die Sperre bleibt fuer die auffaelligen Adressen bestehen.
    const row = (await db.select().from(users).where(eq(users.id, u.id)))[0];
    expect(row?.lockedUntil?.getTime()).toBe(lockedUntil?.getTime());
    freshBrowser();
    expect((await failure(login(u.email, u.password, { ip: attacker }))).code).toBe("invalid_credentials");

    advance(15 * MINUTE + 1000);
    expect((await login(u.email, u.password, { ip: attacker })).user.id).toBe(u.id);
    expect((await db.select().from(users).where(eq(users.id, u.id)))[0]?.lockedUntil).toBeNull();

    const entries = await db.select().from(auditLog).where(eq(auditLog.entityId, u.id));
    expect(entries.filter((a) => a.action === "auth.login_rejected_locked").map((a) => a.data)).toEqual(
      expect.arrayContaining([{ reason: "ip_failed_during_lock" }, { reason: "wrong_password" }]),
    );
    expect(entries.find((a) => a.action === "auth.login" && a.ip === owner)?.data).toEqual({ mfaRequired: false, duringLock: true });
  });

  it("ohne erkennbare Adresse sperrt die Kontosperre wie bisher alle", async () => {
    const u = await createUser();
    for (let i = 0; i < 8; i++) await failure(login(u.email, "falsch-falsch-1", {}));
    expect((await failure(login(u.email, u.password, {}))).code).toBe("invalid_credentials");
    expect((await failure(login(u.email, u.password, { ip: "unknown" }))).code).toBe("invalid_credentials");
    // Eine erkennbare, unauffaellige Adresse darf weiterhin hinein.
    expect((await login(u.email, u.password, { ip: nextIp() })).user.id).toBe(u.id);
  });

  it("deaktivierte Konten bleiben auch von unauffaelliger Adresse gesperrt", async () => {
    const u = await createUser();
    await db.update(users).set({ lockedUntil: DEACTIVATED_UNTIL }).where(eq(users.id, u.id));
    expect((await failure(login(u.email, u.password, { ip: nextIp() }))).code).toBe("invalid_credentials");
    expect(h.jar.has(COOKIE)).toBe(false);
    const actions = (await db.select().from(auditLog).where(eq(auditLog.entityId, u.id))).map((a) => a.action);
    expect(actions).toContain("auth.login_rejected_deactivated");
  });

  it("Rate-Limit je Konto zaehlt je Adresse und sperrt den Inhaber nicht mit aus", async () => {
    const u = await createUser();
    const attacker = nextIp();
    for (let i = 0; i < 20; i++) expect((await failure(login(u.email, "falsch-falsch-1", { ip: attacker }))).code).toBe("invalid_credentials");
    const limited = await failure(login(u.email, "falsch-falsch-1", { ip: attacker }));
    expect(limited.code).toBe("rate_limited");
    expect((await login(u.email, u.password, { ip: nextIp() })).user.id).toBe(u.id);
  });

  it("begrenzt Anmeldeversuche je IP", async () => {
    const ip = nextIp();
    for (let i = 0; i < 30; i++) {
      // Ungueltige Adressen: der Versuch zaehlt fuer die IP, kostet aber nur den Dummy-Hash.
      expect((await failure(login(`x${i}`, "p", { ip }))).code).toBe("invalid_credentials");
    }
    const limited = await failure(login("x", "p", { ip }));
    expect(limited.code).toBe("rate_limited");
    expect(limited.details?.retryAfterSeconds).toBeGreaterThan(0);
    // Andere IP ist nicht betroffen.
    expect((await failure(login("x", "p", { ip: nextIp() }))).code).toBe("invalid_credentials");
  });

  it("rotiert die Sitzung bei erneuter Anmeldung", async () => {
    const u = await createUser();
    await login(u.email, u.password, { ip: nextIp() });
    const first = h.jar.get(COOKIE) ?? "";
    await login(u.email, u.password, { ip: nextIp() });
    const second = h.jar.get(COOKIE) ?? "";
    expect(second).not.toBe(first);
    const rows = await db.select().from(sessions).where(eq(sessions.userId, u.id));
    expect(rows.map((r) => r.tokenHash)).toEqual([hashToken(second)]);

    h.jar.set(COOKIE, first);
    expect(await getCurrentUser()).toBeNull();
    h.jar.set(COOKIE, second);
    expect((await getCurrentUser())?.id).toBe(u.id);
  });

  it("Kundensitzung: 30 Tage, gleitend verlaengert, danach abgelaufen", async () => {
    const u = await createUser();
    await login(u.email, u.password, { ip: nextIp() });
    const start = Date.now();
    let row = (await db.select().from(sessions).where(eq(sessions.userId, u.id)))[0];
    expect(row?.expiresAt.getTime()).toBe(start + 30 * DAY);

    advance(20 * DAY);
    expect((await getCurrentUser())?.id).toBe(u.id);
    row = (await db.select().from(sessions).where(eq(sessions.userId, u.id)))[0];
    expect(row?.expiresAt.getTime()).toBe(start + 50 * DAY);

    advance(29 * DAY);
    expect((await getCurrentUser())?.id).toBe(u.id);
    advance(30 * DAY + 1000);
    expect(await getCurrentUser()).toBeNull();
    expect(await db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(0);
  });

  it("Verwaltungssitzung: 12 Stunden gleitend, harte Obergrenze 7 Tage", async () => {
    const u = await createUser({ role: "staff" });
    await login(u.email, u.password, { ip: nextIp() });
    const token = h.jar.get(COOKIE) ?? "";
    const start = Date.now();
    const row = (await db.select().from(sessions).where(eq(sessions.userId, u.id)))[0];
    expect(row?.expiresAt.getTime()).toBe(start + 12 * HOUR);

    // Regelmaessige Aktivitaet haelt die Sitzung am Leben - aber nicht ueber die Obergrenze hinaus.
    for (let i = 0; i < 16; i++) {
      advance(10 * HOUR);
      expect((await requireStaff()).id).toBe(u.id);
    }
    const extended = (await db.select().from(sessions).where(eq(sessions.userId, u.id)))[0];
    expect(extended?.expiresAt.getTime()).toBe(start + 7 * DAY);
    advance(10 * HOUR);
    expect(await getCurrentUser()).toBeNull();

    // Ohne Aktivitaet endet sie nach 12 Stunden.
    freshBrowser();
    await login(u.email, u.password, { ip: nextIp() });
    expect(h.jar.get(COOKIE)).not.toBe(token);
    advance(12 * HOUR + 1000);
    expect(await getCurrentUser()).toBeNull();
    expect((await failure(requireStaff())).code).toBe("unauthenticated");
  });

  it("logout, logoutAll und listSessions", async () => {
    const u = await createUser();
    await login(u.email, u.password, { ip: "192.0.2.10", userAgent: "Geraet A" });
    const tokenA = h.jar.get(COOKIE) ?? "";
    freshBrowser();
    await login(u.email, u.password, { ip: "192.0.2.11", userAgent: "Geraet B" });

    const list = await listSessions(u.id);
    expect(list).toHaveLength(2);
    expect(list.find((s) => s.current)?.userAgent).toBe("Geraet B");
    expect(list.find((s) => !s.current)?.ip).toBe("192.0.2.10");

    expect(await logoutAll(u.id, { keepCurrent: true })).toBe(1);
    expect((await getCurrentUser())?.id).toBe(u.id);
    h.jar.set(COOKIE, tokenA);
    expect(await getCurrentUser()).toBeNull();

    freshBrowser();
    await login(u.email, u.password, { ip: nextIp() });
    await logout();
    expect(h.jar.has(COOKIE)).toBe(false);
    expect(await getCurrentUser()).toBeNull();

    await login(u.email, u.password, { ip: nextIp() });
    expect(await logoutAll(u.id)).toBeGreaterThanOrEqual(1);
    expect(h.jar.has(COOKIE)).toBe(false);
    expect(await db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(0);
  });

  it("ignoriert gefaelschte Cookies und leitet in Seiten um", async () => {
    h.jar.set(COOKIE, "A".repeat(43));
    expect(await getCurrentUser()).toBeNull();
    h.jar.set(COOKIE, "'; drop table sessions; --");
    expect(await getCurrentUser()).toBeNull();
    await expect(requireUserOrRedirect({ loginPath: "/it/account/login" })).rejects.toThrow("REDIRECT:/it/account/login");

    const u = await createUser();
    freshBrowser();
    await login(u.email, u.password, { ip: nextIp() });
    expect((await requireUserOrRedirect({ loginPath: "/it/account/login" })).id).toBe(u.id);
    // Angemeldet, aber ohne Berechtigung: kein Redirect, sondern forbidden.
    await expect(requireStaffOrRedirect({ loginPath: "/it/account/login" })).rejects.toMatchObject({ code: "forbidden" });
    // Der digest ueberlebt in Produktion die Maskierung der Meldung und laesst die Fehlergrenze "Keine Berechtigung" zeigen.
    const denied = (await requireStaffOrRedirect({ loginPath: "/it/account/login" }).catch((e: unknown) => e)) as { digest?: string };
    expect(denied.digest).toMatch(/^NEXORA_FORBIDDEN;[0-9a-f-]{36}$/);
  });
});

describe("Zwei-Faktor-Anmeldung (TOTP)", () => {
  it("Einrichtung, Pflicht in requireStaff, Replay-Schutz und Deaktivierung", async () => {
    const u = await createUser({ role: "staff", password: "verwaltung-passwort-1" });
    await login(u.email, u.password, { ip: nextIp() });

    const { secret, otpauthUri } = await beginTotpEnrollment();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(new URL(otpauthUri).searchParams.get("secret")).toBe(secret);
    let row = (await db.select().from(users).where(eq(users.id, u.id)))[0];
    expect(row?.totpSecretEncrypted).toMatch(/^v1\./);
    expect(row?.totpSecretEncrypted).not.toContain(secret);
    expect(row?.totpEnabledAt).toBeNull();
    // Solange nicht bestaetigt, ist der zweite Faktor nicht aktiv.
    expect((await requireStaff()).mfaEnabled).toBe(false);

    expect((await failure(confirmTotpEnrollment("000000"))).code).toBe("invalid_totp");
    const enrollCode = totpCode(secret);
    const confirmed = await confirmTotpEnrollment(enrollCode);
    expect(confirmed).toMatchObject({ mfaEnabled: true, mfaVerified: true });
    expect((await requireStaff()).mfaVerified).toBe(true);
    expect((await failure(beginTotpEnrollment())).code).toBe("totp_already_enabled");

    // Neue Anmeldung: Sitzung ist bis zum zweiten Faktor unbestaetigt.
    await logout();
    const again = await login(u.email, u.password, { ip: nextIp() });
    expect(again.mfaRequired).toBe(true);
    expect(again.user).toMatchObject({ mfaEnabled: true, mfaVerified: false });
    const pendingToken = h.jar.get(COOKIE) ?? "";
    const forbidden = await failure(requireStaff());
    expect(forbidden.code).toBe("forbidden");
    expect(forbidden.details?.reason).toBe("mfa_required");
    expect((await failure(requireUser())).details?.reason).toBe("mfa_required");
    await expect(requireStaffOrRedirect({ loginPath: "/it/account/login", mfaPath: "/it/account/mfa" })).rejects.toThrow("REDIRECT:/it/account/mfa");
    // Fehlender zweiter Faktor wird umgeleitet und bekommt keinen Berechtigungs-digest.
    expect((forbidden as { digest?: string }).digest).toBeUndefined();

    expect((await failure(verifyTotp("123"))).code).toBe("invalid_totp");
    // Der bei der Einrichtung verbrauchte Code ist im selben Zeitschritt nicht erneut verwendbar.
    expect((await failure(verifyTotp(enrollCode))).code).toBe("invalid_totp");
    expect((await failure(requireStaff())).code).toBe("forbidden");

    advance(30_000);
    const verified = await verifyTotp(totpCode(secret));
    expect(verified.mfaVerified).toBe(true);
    expect(h.jar.get(COOKIE)).not.toBe(pendingToken);
    expect((await requireStaff()).id).toBe(u.id);
    const sessionRow = (await db.select().from(sessions).where(eq(sessions.userId, u.id)))[0];
    expect(sessionRow?.mfaVerified).toBe(true);
    expect(sessionRow?.expiresAt.getTime()).toBe(Date.now() + 12 * HOUR);

    expect((await failure(disableTotp("falsches-passwort"))).code).toBe("invalid_credentials");
    const disabled = await disableTotp(u.password);
    expect(disabled.mfaEnabled).toBe(false);
    row = (await db.select().from(users).where(eq(users.id, u.id)))[0];
    expect(row?.totpSecretEncrypted).toBeNull();
    expect(row?.totpEnabledAt).toBeNull();
  });

  it("Deaktivierung beendet unbestaetigte (MFA-pending) Sitzungen, statt sie aufzuwerten", async () => {
    const u = await createUser({ role: "admin", password: "verwaltung-passwort-3" });
    await login(u.email, u.password, { ip: nextIp() });
    const { secret } = await beginTotpEnrollment();
    await confirmTotpEnrollment(totpCode(secret));
    const verifiedToken = h.jar.get(COOKIE) ?? "";
    expect(verifiedToken).not.toBe("");

    // Zweiter "Browser": kennt nur das Passwort und bleibt auf den zweiten Faktor wartend.
    freshBrowser();
    const pendingLogin = await login(u.email, u.password, { ip: nextIp() });
    expect(pendingLogin.mfaRequired).toBe(true);
    const pendingToken = h.jar.get(COOKIE) ?? "";
    expect(pendingToken).not.toBe("");
    expect(pendingToken).not.toBe(verifiedToken);
    expect((await failure(requireStaff())).details?.reason).toBe("mfa_required");
    expect(await db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(2);

    // Der Kontoinhaber deaktiviert TOTP in seiner bestaetigten Sitzung.
    h.jar.set(COOKIE, verifiedToken);
    const disabled = await disableTotp(u.password);
    expect(disabled.mfaEnabled).toBe(false);
    expect((await requireAdmin()).id).toBe(u.id);

    // Die wartende Sitzung ist geloescht und wird nicht zur vollwertigen Admin-Sitzung.
    h.jar.set(COOKIE, pendingToken);
    expect(await getCurrentUser()).toBeNull();
    expect((await failure(requireStaff())).code).toBe("unauthenticated");
    expect((await failure(requireAdmin())).code).toBe("unauthenticated");
    const remaining = await db.select().from(sessions).where(eq(sessions.userId, u.id));
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.mfaVerified).toBe(true);
  });

  it("unbestaetigte Sitzung laeuft nach 15 Minuten ab; Fehlversuche sind begrenzt", async () => {
    const u = await createUser({ role: "admin", password: "verwaltung-passwort-2" });
    await login(u.email, u.password, { ip: nextIp() });
    const { secret } = await beginTotpEnrollment();
    await confirmTotpEnrollment(totpCode(secret));
    await logout();

    advance(10 * MINUTE);
    await login(u.email, u.password, { ip: nextIp() });
    for (let i = 0; i < 5; i++) expect((await failure(verifyTotp("000000"))).code).toBe("invalid_totp");
    // Auch der richtige Code hilft nach 5 Versuchen in 5 Minuten nicht mehr.
    expect((await failure(verifyTotp(totpCode(secret)))).code).toBe("rate_limited");
    expect((await failure(requireAdmin())).code).toBe("forbidden");

    advance(15 * MINUTE + 1000);
    expect(await getCurrentUser()).toBeNull();
    expect((await failure(verifyTotp(totpCode(secret)))).code).toBe("unauthenticated");
  });

  it("Kundenkonten koennen TOTP nicht einrichten", async () => {
    const u = await createUser();
    await login(u.email, u.password, { ip: nextIp() });
    expect((await failure(beginTotpEnrollment())).code).toBe("forbidden");
  });
});

describe("Rate-Limit", () => {
  it("zaehlt je Schluessel und Fenster", async () => {
    const key = `test:${++seq}`;
    for (let i = 0; i < 3; i++) await rateLimit(key, 3, 60);
    const err = await failure(rateLimit(key, 3, 60));
    expect(err.code).toBe("rate_limited");
    expect(err.details?.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(err.details?.retryAfterSeconds).toBeLessThanOrEqual(60);
    await rateLimit(`${key}:anderer`, 3, 60);

    advance(60_000);
    await rateLimit(key, 3, 60);
    const rows = await db.select().from(rateLimits).where(eq(rateLimits.key, key));
    expect(rows.map((r) => r.count).sort()).toEqual([1, 4]);
  });

  it("zaehlt gleichzeitige Anfragen atomar", async () => {
    const key = `test:${++seq}`;
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => rateLimit(key, 5, 60)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(7);
    expect((await db.select().from(rateLimits).where(eq(rateLimits.key, key)))[0]?.count).toBe(12);
  });

  it("validiert die Parameter", async () => {
    expect((await failure(rateLimit("", 1, 1))).code).toBe("invalid_input");
    expect((await failure(rateLimit("k", 0, 1))).code).toBe("invalid_input");
    expect((await failure(rateLimit("k", 1, 0.5))).code).toBe("invalid_input");
  });
});

describe("Registrierung, E-Mail-Bestaetigung, Passwort-Reset", () => {
  it("registriert, verschickt die Bestaetigung und verraet bestehende Konten nicht", async () => {
    vi.stubEnv("APP_URL", "https://shop.example.com/");
    const email = `neu${++seq}@example.com`;
    const first = await register({ email: `  ${email.toUpperCase()} `, password: "ein-gutes-passwort", name: "Anna", locale: "de", marketingConsent: true }, { ip: nextIp() });
    expect(first).toEqual({ status: "verification_sent" });
    const row = (await db.select().from(users).where(eq(users.email, email)))[0];
    expect(row).toMatchObject({ role: "customer", name: "Anna", locale: "de", emailVerifiedAt: null });
    expect(row?.marketingConsentAt).not.toBeNull();
    expect(row?.passwordHash).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(h.jar.has(COOKIE)).toBe(false);

    const job = h.jobs[0];
    expect(job).toMatchObject({ type: "email.send", viaTx: true, payload: { to: email, template: "email_verify", locale: "de" } });
    const url = lastJobUrl("email_verify");
    expect(`${url.origin}${url.pathname}`).toBe("https://shop.example.com/de/account/verify");
    const token = url.searchParams.get("token") ?? "";
    const stored = await db.select().from(authTokens).where(eq(authTokens.userId, row?.id ?? ""));
    expect(stored).toHaveLength(1);
    expect(stored[0]?.tokenHash).toBe(hashToken(token));
    expect(stored[0]?.expiresAt.getTime()).toBe(Date.now() + 24 * HOUR);

    expect((await verifyEmail(token)).userId).toBe(row?.id);
    expect((await db.select().from(users).where(eq(users.email, email)))[0]?.emailVerifiedAt).not.toBeNull();
    expect((await failure(verifyEmail(token))).code).toBe("invalid_token");

    // Zweite Registrierung mit derselben Adresse: gleiche Antwort, kein zweites Konto, Passwort unveraendert.
    h.jobs.length = 0;
    const second = await register({ email, password: "anderes-passwort-9" }, { ip: nextIp() });
    expect(second).toEqual(first);
    expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(1);
    expect(h.jobs).toHaveLength(1);
    expect(h.jobs[0]?.payload.template).toBe("password_reset");
    expect((await failure(login(email, "anderes-passwort-9", { ip: nextIp() }))).code).toBe("invalid_credentials");
    expect((await login(email, "ein-gutes-passwort", { ip: nextIp() })).user.email).toBe(email);
  });

  it("lehnt schwache Passwoerter und ungueltige Eingaben ab", async () => {
    expect((await failure(register({ email: "a@example.com", password: "kurz" }, { ip: nextIp() }))).code).toBe("weak_password");
    expect((await failure(register({ email: "kunde@example.com", password: "kunde@example.com" }, { ip: nextIp() }))).details?.reason).toBe("same_as_email");
    expect((await failure(register({ email: "keine-adresse", password: "ein-gutes-passwort" }, { ip: nextIp() }))).code).toBe("invalid_input");
    expect(h.jobs).toHaveLength(0);
  });

  it("Reset-Token ist einmalig, 60 Minuten gueltig und beendet alle Sitzungen", async () => {
    vi.stubEnv("APP_URL", "https://shop.example.com");
    const u = await createUser();
    await login(u.email, u.password, { ip: nextIp() });
    freshBrowser();
    await login(u.email, u.password, { ip: nextIp() });
    expect(await db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(2);

    const unknown = await requestPasswordReset("gibt-es-nicht@example.com", { ip: nextIp() });
    expect(h.jobs).toHaveLength(0);
    const known = await requestPasswordReset(u.email, { ip: nextIp() });
    expect(known).toEqual(unknown);
    expect(h.jobs).toHaveLength(1);
    expect(h.jobs[0]).toMatchObject({ type: "email.send", payload: { to: u.email, template: "password_reset", locale: "it", entity: "user", entityId: u.id } });
    const url = lastJobUrl("password_reset");
    expect(`${url.origin}${url.pathname}`).toBe("https://shop.example.com/it/account/reset");
    const token = url.searchParams.get("token") ?? "";
    const stored = (await db.select().from(authTokens).where(and(eq(authTokens.userId, u.id), eq(authTokens.purpose, "password_reset"))))[0];
    expect(stored?.tokenHash).toBe(hashToken(token));
    expect(stored?.tokenHash).not.toBe(token);
    expect(stored?.expiresAt.getTime()).toBe(Date.now() + 60 * MINUTE);

    // Ein zu schwaches Passwort verbraucht das Token nicht.
    expect((await failure(resetPassword(token, "kurz", { ip: nextIp() }))).code).toBe("weak_password");
    expect((await failure(resetPassword("x".repeat(43), "neues-passwort-123", { ip: nextIp() }))).code).toBe("invalid_token");

    await resetPassword(token, "neues-passwort-123", { ip: nextIp() });
    expect(await db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(0);
    expect(await getCurrentUser()).toBeNull();
    expect((await failure(resetPassword(token, "noch-ein-passwort-1", { ip: nextIp() }))).code).toBe("invalid_token");
    expect((await failure(login(u.email, u.password, { ip: nextIp() }))).code).toBe("invalid_credentials");
    expect((await login(u.email, "neues-passwort-123", { ip: nextIp() })).user.id).toBe(u.id);
    expect((await db.select().from(users).where(eq(users.id, u.id)))[0]?.emailVerifiedAt).not.toBeNull();
  });

  it("abgelaufene und ersetzte Reset-Tokens sind ungueltig; Reset hebt eine Sperre auf", async () => {
    const u = await createUser();
    await requestPasswordReset(u.email, { ip: nextIp() });
    const first = lastJobUrl("password_reset").searchParams.get("token") ?? "";
    await requestPasswordReset(u.email, { ip: nextIp() });
    const second = lastJobUrl("password_reset").searchParams.get("token") ?? "";
    expect(second).not.toBe(first);
    expect((await failure(resetPassword(first, "neues-passwort-123", { ip: nextIp() }))).code).toBe("invalid_token");

    advance(60 * MINUTE + 1000);
    expect((await failure(resetPassword(second, "neues-passwort-123", { ip: nextIp() }))).code).toBe("invalid_token");

    const ip = nextIp();
    for (let i = 0; i < 8; i++) await failure(login(u.email, "falsch-falsch-1", { ip }));
    await requestPasswordReset(u.email, { ip: nextIp() });
    const third = lastJobUrl("password_reset").searchParams.get("token") ?? "";
    await resetPassword(third, "neues-passwort-123", { ip: nextIp() });
    expect((await login(u.email, "neues-passwort-123", { ip })).user.id).toBe(u.id);
  });

  it("begrenzt Reset-Mails je Konto, ohne das nach aussen zu zeigen", async () => {
    const u = await createUser();
    for (let i = 0; i < 5; i++) expect(await requestPasswordReset(u.email, { ip: nextIp() })).toEqual({ status: "sent_if_exists" });
    expect(h.jobs).toHaveLength(3);
  });
});

describe("Kundenkonto", () => {
  it("changePassword verlangt das alte Passwort und beendet andere Sitzungen", async () => {
    const u = await createUser();
    await login(u.email, u.password, { ip: nextIp() });
    const other = h.jar.get(COOKIE) ?? "";
    freshBrowser();
    await login(u.email, u.password, { ip: nextIp() });
    const current = h.jar.get(COOKIE) ?? "";

    expect((await failure(changePassword(u.id, { currentPassword: "falsch", newPassword: "neues-passwort-123" }))).code).toBe("invalid_credentials");
    expect((await failure(changePassword(u.id, { currentPassword: u.password, newPassword: "kurz" }))).code).toBe("weak_password");
    expect((await failure(changePassword(u.id, { currentPassword: u.password, newPassword: u.password }))).details?.reason).toBe("unchanged");
    await changePassword(u.id, { currentPassword: u.password, newPassword: "neues-passwort-123" });

    expect((await getCurrentUser())?.id).toBe(u.id);
    expect(h.jar.get(COOKIE)).toBe(current);
    h.jar.set(COOKIE, other);
    expect(await getCurrentUser()).toBeNull();
    freshBrowser();
    expect((await failure(login(u.email, u.password, { ip: nextIp() }))).code).toBe("invalid_credentials");
    expect((await login(u.email, "neues-passwort-123", { ip: nextIp() })).user.id).toBe(u.id);
  });

  it("updateProfile aendert Name, Sprache und Einwilligung", async () => {
    const u = await createUser();
    const p1 = await updateProfile(u.id, { name: "  Maria Rossi ", locale: "de", marketingConsent: true });
    expect(p1).toMatchObject({ name: "Maria Rossi", locale: "de", marketingConsent: true });
    const grantedAt = (await db.select().from(users).where(eq(users.id, u.id)))[0]?.marketingConsentAt;
    advance(DAY);
    await updateProfile(u.id, { marketingConsent: true });
    expect((await db.select().from(users).where(eq(users.id, u.id)))[0]?.marketingConsentAt).toEqual(grantedAt);
    const p2 = await updateProfile(u.id, { marketingConsent: false, name: "" });
    expect(p2).toMatchObject({ name: null, locale: "de", marketingConsent: false });
    expect((await failure(updateProfile(u.id, { locale: "xx" as "de" }))).code).toBe("invalid_input");
    const actions = (await db.select().from(auditLog).where(eq(auditLog.entityId, u.id))).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["consent.marketing_granted", "consent.marketing_withdrawn"]));
  });

  it("Adressverwaltung mit Standardadresse und Eigentumspruefung", async () => {
    const u = await createUser();
    const stranger = await createUser();
    const base = { name: "Maria Rossi", line1: "Via Roma 1", postalCode: "20121", city: "Milano", province: "MI", country: "it" };
    const a1 = await createAddress(u.id, base);
    expect(a1).toMatchObject({ isDefault: true, country: "IT", company: null, phone: null });
    const a2 = await createAddress(u.id, { ...base, line1: "Via Dante 5", company: "  ", codiceFiscale: "rssmra80a01f205x", sdiCode: "abcdefg", pec: "Maria@PEC.it" });
    expect(a2).toMatchObject({ isDefault: false, codiceFiscale: "RSSMRA80A01F205X", sdiCode: "ABCDEFG", pec: "maria@pec.it", company: null });
    const a3 = await createAddress(u.id, { ...base, line1: "Corso Como 9", isDefault: true });
    expect((await listAddresses(u.id)).map((a) => [a.id, a.isDefault])).toEqual(
      expect.arrayContaining([
        [a1.id, false],
        [a2.id, false],
        [a3.id, true],
      ]),
    );
    expect((await listAddresses(u.id))[0]?.id).toBe(a3.id);

    await setDefaultAddress(u.id, a2.id);
    expect((await listAddresses(u.id)).filter((a) => a.isDefault).map((a) => a.id)).toEqual([a2.id]);
    const updated = await updateAddress(u.id, a2.id, { ...base, city: "Torino" });
    expect(updated).toMatchObject({ city: "Torino", isDefault: true, codiceFiscale: null });

    expect((await failure(updateAddress(stranger.id, a1.id, base))).code).toBe("address_not_found");
    expect((await failure(deleteAddress(stranger.id, a1.id))).code).toBe("address_not_found");
    expect((await failure(setDefaultAddress(stranger.id, a1.id))).code).toBe("address_not_found");
    expect((await failure(createAddress(u.id, { ...base, country: "Italien" }))).code).toBe("invalid_input");
    expect((await failure(createAddress(u.id, { ...base, codiceFiscale: "123" }))).code).toBe("invalid_input");
    expect((await failure(createAddress(u.id, { ...base, line1: "" }))).code).toBe("invalid_input");

    await deleteAddress(u.id, a2.id);
    const rest = await listAddresses(u.id);
    expect(rest).toHaveLength(2);
    expect(rest.filter((a) => a.isDefault)).toHaveLength(1);
    expect(await db.select().from(addresses).where(eq(addresses.userId, stranger.id))).toHaveLength(0);
  });
});

describe("Audit-Log", () => {
  it("schreibt Akteur und IP, maskiert Geheimnisse", async () => {
    const u = await createUser({ role: "admin", password: "verwaltung-passwort-3" });
    vi.stubEnv("TRUST_PROXY", "true");
    h.headers.set("x-real-ip", "198.51.100.23");
    const entityId = `audit-${++seq}`;
    await audit({
      action: "settings.updated",
      entity: "settings",
      entityId,
      data: { password: "streng-geheim", smtp: { smtpPassword: "auch-geheim", host: "mail.example.com" }, regime: "ordinario" },
      actor: { id: u.id, email: u.email, name: null, role: "admin", locale: "it", adminLocale: null, mfaEnabled: false, mfaVerified: true },
    });
    const row = (await db.select().from(auditLog).where(eq(auditLog.entityId, entityId)))[0];
    expect(row).toMatchObject({ action: "settings.updated", entity: "settings", actorId: u.id, actorEmail: u.email, ip: "198.51.100.23" });
    expect(row?.data).toEqual({ password: "[redacted]", smtp: { smtpPassword: "[redacted]", host: "mail.example.com" }, regime: "ordinario" });

    h.headers.clear();
    await audit({ action: "system.task", entityId: `${entityId}-2` });
    const anonymous = (await db.select().from(auditLog).where(eq(auditLog.entityId, `${entityId}-2`)))[0];
    expect(anonymous).toMatchObject({ actorId: null, actorEmail: null, ip: null, data: null });
  });

  it("protokolliert Anmeldungen ohne Passwort", async () => {
    const u = await createUser({ password: "sehr-geheimes-passwort" });
    await login(u.email, u.password, { ip: "203.0.113.50" });
    await failure(login(u.email, "voellig-falsches-passwort", { ip: "203.0.113.50" }));
    const rows = await db.select().from(auditLog).where(eq(auditLog.entityId, u.id));
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(["auth.login", "auth.login_failed"]));
    expect(rows.every((r) => r.ip === "203.0.113.50")).toBe(true);
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain("sehr-geheimes-passwort");
    expect(dump).not.toContain("voellig-falsches-passwort");
  });
});

describe("DSGVO", () => {
  async function seedOrder(userId: string, email: string) {
    const address = { name: "Maria Rossi", line1: "Via Roma 1", postalCode: "20121", city: "Milano", province: "MI", country: "IT" };
    const number = `O-2026-${String(++seq).padStart(6, "0")}`;
    const order = (
      await db
        .insert(orders)
        .values({
          number,
          userId,
          email,
          status: "paid",
          billingAddress: address,
          shippingAddress: address,
          itemsNetCents: 4098,
          taxCents: 902,
          totalCents: 5000,
          taxCountry: "IT",
          taxRegime: "ordinario",
          taxTreatment: "domestic",
          accessTokenHash: hashToken(`zugriff-${seq}`),
          termsAcceptedAt: new Date(),
        })
        .returning()
    )[0];
    if (!order) throw new Error("Bestellung nicht angelegt.");
    await db.insert(orderItems).values({
      orderId: order.id,
      sku: "SKU-1",
      name: "Lampe",
      quantity: 2,
      unitNetCents: 2049,
      unitGrossCents: 2500,
      vatRateBp: 2200,
      netCents: 4098,
      vatCents: 902,
      grossCents: 5000,
    });
    const fullNumber = `FT 2026/${String(seq).padStart(6, "0")}`;
    await db.insert(invoices).values({
      type: "invoice",
      series: "FT",
      year: 2026,
      number: seq,
      fullNumber,
      orderId: order.id,
      customer: { type: "b2c", name: "Maria Rossi", email, address },
      seller: { legalName: "Shop SRL" },
      lines: [],
      netCents: 4098,
      taxCents: 902,
      totalCents: 5000,
      taxRegime: "ordinario",
      taxCountry: "IT",
      taxTreatment: "domestic",
    });
    return { orderId: order.id, number, fullNumber };
  }

  it("exportiert Profil, Adressen, Bestellungen mit Positionen, Rechnungsnummern und Einwilligungen", async () => {
    const u = await createUser();
    await updateProfile(u.id, { marketingConsent: true });
    await createAddress(u.id, { name: "Maria Rossi", line1: "Via Roma 1", postalCode: "20121", city: "Milano", country: "IT" });
    const seeded = await seedOrder(u.id, u.email);
    await login(u.email, u.password, { ip: "192.0.2.77" });

    const data = await exportUserData(u.id);
    expect(data.profile).toMatchObject({ id: u.id, email: u.email, name: "Test Person", role: "customer" });
    expect(data.consents.marketing.granted).toBe(true);
    expect(data.consents.marketing.grantedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(data.consents.terms).toEqual([{ orderNumber: seeded.number, acceptedAt: expect.any(String) }]);
    expect(data.addresses).toHaveLength(1);
    expect(data.addresses[0]).toMatchObject({ city: "Milano", isDefault: true });
    expect(data.orders).toHaveLength(1);
    expect(data.orders[0]).toMatchObject({ number: seeded.number, totalCents: 5000, email: u.email });
    expect(data.orders[0]?.items).toEqual([expect.objectContaining({ sku: "SKU-1", quantity: 2, grossCents: 5000, vatRateBp: 2200 })]);
    expect(data.orders[0]?.invoices).toEqual([expect.objectContaining({ fullNumber: seeded.fullNumber, type: "invoice" })]);
    expect(data.sessions[0]).toMatchObject({ ip: "192.0.2.77" });

    const json = JSON.stringify(data);
    expect(JSON.parse(json)).toEqual(data);
    expect(json).not.toContain("scrypt$");
    expect(json).not.toContain(h.jar.get(COOKIE));
    const requests = await db.select().from(gdprRequests).where(eq(gdprRequests.userId, u.id));
    expect(requests).toEqual([expect.objectContaining({ type: "export", status: "completed", email: u.email })]);
    expect((await failure(exportUserData("00000000-0000-4000-8000-000000000000"))).code).toBe("user_not_found");
  });

  it("Loeschung anonymisiert das Konto, behaelt aber Bestellungen und Rechnungen", async () => {
    const u = await createUser();
    await createAddress(u.id, { name: "Maria Rossi", line1: "Via Roma 1", postalCode: "20121", city: "Milano", country: "IT" });
    const seeded = await seedOrder(u.id, u.email);
    await login(u.email, u.password, { ip: nextIp() });
    await requestPasswordReset(u.email, { ip: nextIp() });

    const { requestId } = await requestErasure(u.id, "Bitte alles loeschen");
    expect((await requestErasure(u.id)).requestId).toBe(requestId);
    expect((await db.select().from(gdprRequests).where(eq(gdprRequests.id, requestId)))[0]).toMatchObject({ status: "pending", type: "erasure" });

    await eraseUser(u.id);

    const row = (await db.select().from(users).where(eq(users.id, u.id)))[0];
    expect(row).toMatchObject({
      email: `deleted+${u.id}@invalid`,
      name: null,
      passwordHash: null,
      totpSecretEncrypted: null,
      marketingConsentAt: null,
      emailVerifiedAt: null,
    });
    expect(row?.deletedAt).not.toBeNull();
    expect(await db.select().from(addresses).where(eq(addresses.userId, u.id))).toHaveLength(0);
    expect(await db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(0);
    expect(await db.select().from(authTokens).where(eq(authTokens.userId, u.id))).toHaveLength(0);

    // Aufbewahrungspflicht: Bestellung, Positionen und Rechnung bleiben vollstaendig, nur die Kontoverknuepfung faellt weg.
    const order = (await db.select().from(orders).where(eq(orders.id, seeded.orderId)))[0];
    expect(order).toMatchObject({ number: seeded.number, userId: null, email: u.email, totalCents: 5000 });
    expect(order?.billingAddress.name).toBe("Maria Rossi");
    expect(await db.select().from(orderItems).where(eq(orderItems.orderId, seeded.orderId))).toHaveLength(1);
    const invoice = (await db.select().from(invoices).where(eq(invoices.orderId, seeded.orderId)))[0];
    expect(invoice).toMatchObject({ fullNumber: seeded.fullNumber, totalCents: 5000 });
    expect(invoice?.customer.email).toBe(u.email);

    const requests = await db.select().from(gdprRequests).where(eq(gdprRequests.userId, u.id));
    expect(requests).toEqual([expect.objectContaining({ id: requestId, status: "completed", email: `deleted+${u.id}@invalid` })]);
    expect(requests[0]?.completedAt).not.toBeNull();
    const ownAudit = await db.select().from(auditLog).where(eq(auditLog.actorId, u.id));
    expect(ownAudit.length).toBeGreaterThan(0);
    expect(ownAudit.every((a) => a.actorEmail === `deleted+${u.id}@invalid`)).toBe(true);

    // Sitzung ist weg, Anmeldung und Reset sind nicht mehr moeglich, die Adresse ist wieder frei.
    expect(await getCurrentUser()).toBeNull();
    expect((await failure(login(u.email, u.password, { ip: nextIp() }))).code).toBe("invalid_credentials");
    h.jobs.length = 0;
    await requestPasswordReset(`deleted+${u.id}@invalid`, { ip: nextIp() });
    expect(h.jobs).toHaveLength(0);
    await eraseUser(u.id);
    expect(await db.select().from(gdprRequests).where(eq(gdprRequests.userId, u.id))).toHaveLength(1);
    expect(await register({ email: u.email, password: "ein-neues-passwort-1" }, { ip: nextIp() })).toEqual({ status: "verification_sent" });
    expect(await db.select().from(users).where(eq(users.email, u.email))).toHaveLength(1);
  });

  it("Loeschung ohne vorherigen Antrag legt einen abgeschlossenen Antrag an", async () => {
    const u = await createUser();
    await eraseUser(u.id, { note: "telefonisch beantragt" });
    const requests = await db.select().from(gdprRequests).where(eq(gdprRequests.userId, u.id));
    expect(requests).toEqual([expect.objectContaining({ type: "erasure", status: "completed", note: "telefonisch beantragt" })]);
    expect((await failure(requestErasure(u.id))).code).toBe("user_not_found");
  });
});

describe("Benutzerverwaltung", () => {
  it("der letzte Administrator kann nicht herabgestuft, deaktiviert oder geloescht werden", async () => {
    // Vorhandene Administratoren aus anderen Tests neutralisieren, damit genau einer uebrig ist.
    await db.update(users).set({ role: "staff" }).where(eq(users.role, "admin"));
    const admin = await createUser({ role: "admin", password: "verwaltung-passwort-9" });
    await login(admin.email, admin.password, { ip: nextIp() });

    expect((await failure(setUserRole(admin.id, "staff"))).code).toBe("last_admin");
    expect((await failure(deactivateUser(admin.id))).code).toBe("last_admin");
    expect((await failure(eraseUser(admin.id))).code).toBe("last_admin");
    expect((await db.select().from(users).where(eq(users.id, admin.id)))[0]).toMatchObject({ role: "admin", lockedUntil: null, deletedAt: null });

    expect((await failure(createStaffUser({ email: "zweiter@example.com", password: "zu-kurz-11", role: "admin" }))).code).toBe("weak_password");
    const second = await createStaffUser({ email: "Zweiter@Example.com", password: "zweites-passwort-12", role: "admin", name: "Zweiter" });
    expect(second).toMatchObject({ email: "zweiter@example.com", role: "admin", active: true, emailVerified: true });
    expect((await failure(createStaffUser({ email: "zweiter@example.com", password: "zweites-passwort-12", role: "staff" }))).code).toBe("email_taken");

    // Ein deaktivierter zweiter Administrator zaehlt nicht.
    await deactivateUser(second.id);
    expect((await failure(setUserRole(admin.id, "customer"))).code).toBe("last_admin");
    expect((await failure(login("zweiter@example.com", "zweites-passwort-12", { ip: nextIp() }))).code).toBe("invalid_credentials");
    expect((await getCurrentUser())?.id).toBe(admin.id);
    expect((await reactivateUser(second.id)).active).toBe(true);

    // Mit einem zweiten aktiven Administrator ist die Herabstufung erlaubt und beendet die Sitzungen.
    const demoted = await setUserRole(admin.id, "staff");
    expect(demoted.role).toBe("staff");
    expect(await getCurrentUser()).toBeNull();
    await login(admin.email, admin.password, { ip: nextIp() });
    expect((await failure(setUserRole(second.id, "staff"))).code).toBe("forbidden");
    expect((await failure(listUsers())).code).toBe("forbidden");

    const actions = (await db.select().from(auditLog).where(eq(auditLog.actorId, admin.id))).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["user.staff_created", "user.deactivated", "user.reactivated", "user.role_changed"]));
  });

  it("listUsers filtert und blaettert; Verwaltung nur fuer Administratoren", async () => {
    const customer = await createUser();
    await login(customer.email, customer.password, { ip: nextIp() });
    expect((await failure(listUsers())).code).toBe("forbidden");
    expect((await failure(createStaffUser({ email: "x@example.com", password: "ein-langes-passwort", role: "staff" }))).code).toBe("forbidden");
    expect((await failure(deactivateUser(customer.id))).code).toBe("forbidden");
    freshBrowser();
    expect((await failure(listUsers())).code).toBe("unauthenticated");

    const admin = await createUser({ role: "admin", password: "verwaltung-passwort-7" });
    await login(admin.email, admin.password, { ip: nextIp() });
    const erased = await createUser();
    await eraseUser(erased.id);

    const admins = await listUsers({ role: "admin" });
    expect(admins.items.every((i) => i.role === "admin")).toBe(true);
    expect(admins.items.map((i) => i.id)).toContain(admin.id);
    const found = await listUsers({ search: customer.email.toUpperCase() });
    expect(found.items.map((i) => i.id)).toEqual([customer.id]);
    const all = await listUsers({ pageSize: 2, page: 1 });
    expect(all.items).toHaveLength(2);
    expect(all.total).toBeGreaterThan(2);
    const everyone = await listUsers({ pageSize: 200 });
    expect(everyone.items.map((i) => i.id)).not.toContain(erased.id);
    expect(JSON.stringify(everyone)).not.toContain("scrypt$");

    await deactivateUser(customer.id);
    expect((await listUsers({ search: customer.email })).items[0]).toMatchObject({ active: false, lockedUntil: null });
    expect((await failure(setUserRole("keine-uuid", "staff"))).code).toBe("invalid_input");
    expect((await failure(setUserRole(erased.id, "staff"))).code).toBe("user_not_found");
  });
});

describe("Aufraeumen", () => {
  it("entfernt abgelaufene Sitzungen, alte Tokens und alte Zaehlerfenster", async () => {
    const u = await createUser();
    await login(u.email, u.password, { ip: nextIp() });
    await requestPasswordReset(u.email, { ip: nextIp() });
    advance(31 * DAY);
    const result = await cleanupExpiredAuthData();
    expect(result.sessions).toBeGreaterThanOrEqual(1);
    expect(result.authTokens).toBeGreaterThanOrEqual(1);
    expect(result.rateLimits).toBeGreaterThanOrEqual(1);
    expect(await db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(0);
    expect(await db.select().from(authTokens).where(eq(authTokens.userId, u.id))).toHaveLength(0);
  });
});
