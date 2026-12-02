import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  recorded: [] as Record<string, unknown>[],
  withdrawn: [] as Record<string, unknown>[],
  failRecord: false,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
  headers: async () => ({ get: () => null }),
}));

vi.mock("@/server/jobs", () => ({ enqueueJob: async () => undefined }));

vi.mock("@/server/marketing", () => ({
  NEWSLETTER_CONSENT_VERSION: "newsletter-test",
  recordConsent: async (input: Record<string, unknown>) => {
    if (h.failRecord) throw new Error("smtp down");
    h.recorded.push(input);
    return { consentId: "c", token: "t", confirmation: "logged_only" };
  },
  withdrawConsent: async (ref: Record<string, unknown>) => {
    h.withdrawn.push(ref);
    return { withdrawn: 1 };
  },
}));

import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { users } from "@/db/schema";
import { hashPassword, register, updateProfile } from "./index";
import { syncMarketingConsent } from "./account";

let db: Db;
let seq = 0;

function nextIp(): string {
  seq += 1;
  return `10.77.${seq % 250}.9`;
}

async function createUser() {
  seq += 1;
  const email = `consent${seq}@example.com`;
  const row = (await db.insert(users).values({ email, passwordHash: await hashPassword("richtiges-passwort-1"), role: "customer", locale: "fr" }).returning())[0];
  if (!row) throw new Error("Benutzer nicht angelegt.");
  return row;
}

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
});

beforeEach(() => {
  h.recorded.length = 0;
  h.withdrawn.length = 0;
  h.failRecord = false;
});

describe("Werbeeinwilligung an das Marketing-Modul", () => {
  it("startet bei der Registrierung mit Haken das Double-Opt-in", async () => {
    await register({ email: "neu-mit-haken@example.com", password: "ein-gutes-passwort", locale: "it", marketingConsent: true }, { ip: nextIp() });
    expect(h.recorded).toHaveLength(1);
    expect(h.recorded[0]).toMatchObject({ email: "neu-mit-haken@example.com", source: "registration", locale: "it", consentVersion: "newsletter-test" });
    expect(typeof h.recorded[0]?.userId).toBe("string");
    expect(h.withdrawn).toEqual([]);
  });

  it("meldet ohne Haken nichts und widerruft auch nichts", async () => {
    await register({ email: "neu-ohne-haken@example.com", password: "ein-gutes-passwort", marketingConsent: false }, { ip: nextIp() });
    expect(h.recorded).toEqual([]);
    expect(h.withdrawn).toEqual([]);
  });

  it("meldet fuer eine bereits registrierte Adresse keine Einwilligung", async () => {
    const existing = await createUser();
    await register({ email: existing.email, password: "ein-gutes-passwort", marketingConsent: true }, { ip: nextIp() });
    expect(h.recorded).toEqual([]);
  });

  it("meldet im Profil nur tatsaechliche Aenderungen (erteilen, widerrufen)", async () => {
    const u = await createUser();
    await updateProfile(u.id, { marketingConsent: true });
    await updateProfile(u.id, { marketingConsent: true });
    expect(h.recorded).toHaveLength(1);
    expect(h.recorded[0]).toMatchObject({ email: u.email, userId: u.id, source: "account", locale: "fr" });
    await updateProfile(u.id, { marketingConsent: false });
    await updateProfile(u.id, { name: "Ohne Einwilligungsaenderung" });
    expect(h.withdrawn).toEqual([{ email: u.email }]);
  });

  it("bricht bei einem Fehler des Marketing-Moduls nicht ab", async () => {
    h.failRecord = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const u = await createUser();
    await expect(updateProfile(u.id, { marketingConsent: true })).resolves.toMatchObject({ marketingConsent: true });
    expect(await syncMarketingConsent({ granted: true, email: u.email, userId: u.id, locale: "fr", source: "account" })).toBe("failed");
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
