import { scryptSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ headers: new Map<string, string>() }));

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => h.headers.get(name.toLowerCase()) ?? null }),
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}));

import { DomainError } from "@/server/contracts";
import { sanitizeAuditData } from "./audit";
import { decryptSecret, encryptSecret, hashToken, randomToken } from "./crypto";
import { assertPasswordPolicy, hashPassword, needsRehash, verifyPassword } from "./password";
import { assertSameOrigin, getClientIp } from "./request";
import { sessionCookieName, sessionCookieOptions } from "./sessions";
import { base32Decode, base32Encode, buildOtpauthUri, generateTotpSecret, hotp, totpCode, verifyTotpCode } from "./totp";

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof DomainError) return err.code;
    throw err;
  }
  return "no_error";
}

afterEach(() => {
  vi.unstubAllEnvs();
  h.headers.clear();
});

describe("Passwort-Hashing", () => {
  it("erzeugt das Format scrypt$N$r$p$salt$hash mit 16 Byte Salt und 64 Byte Hash", async () => {
    const hash = await hashPassword("korrektes-pferd-batterie");
    const parts = hash.split("$");
    expect(parts.slice(0, 4)).toEqual(["scrypt", "32768", "8", "1"]);
    expect(Buffer.from(parts[4] ?? "", "base64")).toHaveLength(16);
    expect(Buffer.from(parts[5] ?? "", "base64")).toHaveLength(64);
    expect(hash).not.toContain("korrektes");
  });

  it("prueft richtig und falsch, gleiche Passwoerter ergeben verschiedene Hashes", async () => {
    const a = await hashPassword("korrektes-pferd-batterie");
    const b = await hashPassword("korrektes-pferd-batterie");
    expect(a).not.toBe(b);
    expect(await verifyPassword("korrektes-pferd-batterie", a)).toBe(true);
    expect(await verifyPassword("korrektes-pferd-batteriE", a)).toBe(false);
    expect(await verifyPassword("", a)).toBe(false);
  });

  it("lehnt unlesbare oder gefaehrliche Hashwerte ab, ohne zu werfen", async () => {
    expect(await verifyPassword("x", "")).toBe(false);
    expect(await verifyPassword("x", "bcrypt$10$abc")).toBe(false);
    expect(await verifyPassword("x", "scrypt$1073741824$8$1$AAAAAAAAAAAAAAAAAAAAAA==$" + Buffer.alloc(64).toString("base64"))).toBe(false);
    expect(await verifyPassword("x", "scrypt$32768$8$1$AAAA$AAAA")).toBe(false);
  });

  it("erkennt veraltete Parameter (needsRehash) und prueft sie trotzdem korrekt", async () => {
    const salt = Buffer.alloc(16, 7);
    const old = scryptSync("altes-passwort-123", salt, 64, { N: 16384, r: 8, p: 1 });
    const stored = `scrypt$16384$8$1$${salt.toString("base64")}$${old.toString("base64")}`;
    expect(await verifyPassword("altes-passwort-123", stored)).toBe(true);
    expect(needsRehash(stored)).toBe(true);
    expect(needsRehash(await hashPassword("neues-passwort-123"))).toBe(false);
    expect(needsRehash("kaputt")).toBe(true);
  });

  it("setzt die Passwortregeln durch", () => {
    expect(codeOf(() => assertPasswordPolicy("123456789"))).toBe("weak_password");
    expect(codeOf(() => assertPasswordPolicy("1234567890"))).toBe("no_error");
    expect(codeOf(() => assertPasswordPolicy("12345678901", { role: "staff" }))).toBe("weak_password");
    expect(codeOf(() => assertPasswordPolicy("12345678901", { role: "admin" }))).toBe("weak_password");
    expect(codeOf(() => assertPasswordPolicy("123456789012", { role: "admin" }))).toBe("no_error");
    expect(codeOf(() => assertPasswordPolicy("a".repeat(200)))).toBe("no_error");
    expect(codeOf(() => assertPasswordPolicy("a".repeat(201)))).toBe("weak_password");
    expect(codeOf(() => assertPasswordPolicy("Kunde@Example.com", { email: "kunde@example.com" }))).toBe("weak_password");
  });
});

describe("Verschluesselung und Tokens", () => {
  it("ver- und entschluesselt im Format v1.<iv>.<tag>.<cipher>", () => {
    const enc = encryptSecret("JBSWY3DPEHPK3PXP äöü €");
    expect(enc).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$/);
    expect(enc).not.toContain("JBSWY3DP");
    expect(decryptSecret(enc)).toBe("JBSWY3DPEHPK3PXP äöü €");
    expect(encryptSecret("x")).not.toBe(encryptSecret("x"));
    expect(decryptSecret(encryptSecret(""))).toBe("");
  });

  it("erkennt Manipulation an IV, Tag und Chiffrat", () => {
    const enc = encryptSecret("geheime-zugangsdaten");
    const parts = enc.split(".");
    for (const index of [1, 2, 3]) {
      const bytes = Buffer.from(parts[index] ?? "", "base64url");
      bytes[0] = (bytes[0] ?? 0) ^ 0x01;
      const tampered = parts.map((p, i) => (i === index ? bytes.toString("base64url") : p)).join(".");
      expect(codeOf(() => decryptSecret(tampered))).toBe("decrypt_failed");
    }
    expect(codeOf(() => decryptSecret(`${enc}x`))).toBe("decrypt_failed");
    expect(codeOf(() => decryptSecret("v2." + parts.slice(1).join(".")))).toBe("decrypt_failed");
    expect(codeOf(() => decryptSecret("kein-format"))).toBe("decrypt_failed");
    expect(codeOf(() => decryptSecret(""))).toBe("decrypt_failed");
  });

  it("entschluesselt nicht mit einem anderen APP_SECRET", () => {
    vi.stubEnv("APP_SECRET", "a".repeat(40));
    const enc = encryptSecret("wert");
    expect(decryptSecret(enc)).toBe("wert");
    vi.stubEnv("APP_SECRET", "b".repeat(40));
    expect(codeOf(() => decryptSecret(enc))).toBe("decrypt_failed");
  });

  it("hashToken ist SHA-256 hex, randomToken ist URL-sicher und zufaellig", () => {
    expect(hashToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    const t = randomToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(t);
    expect(randomToken(16)).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(codeOf(() => randomToken(4))).toBe("invalid_input");
  });
});

describe("TOTP", () => {
  it("Base32 nach RFC 4648", () => {
    const vectors: [string, string][] = [
      ["", ""],
      ["f", "MY"],
      ["fo", "MZXQ"],
      ["foo", "MZXW6"],
      ["foob", "MZXW6YQ"],
      ["fooba", "MZXW6YTB"],
      ["foobar", "MZXW6YTBOI"],
    ];
    for (const [plain, encoded] of vectors) {
      expect(base32Encode(Buffer.from(plain))).toBe(encoded);
      expect(base32Decode(encoded).toString()).toBe(plain);
    }
    expect(base32Decode("mzxw 6ytb-oi======").toString()).toBe("foobar");
    expect(codeOf(() => base32Decode("MZXW1"))).toBe("invalid_base32");
  });

  it("HOTP nach RFC 4226 (Anhang D)", () => {
    const key = Buffer.from("12345678901234567890");
    const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
    expected.forEach((code, counter) => expect(hotp(key, counter)).toBe(code));
  });

  it("TOTP nach RFC 6238 (Anhang B, SHA-1, 8 Stellen)", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    const vectors: [number, string][] = [
      [59, "94287082"],
      [1111111109, "07081804"],
      [1111111111, "14050471"],
      [1234567890, "89005924"],
      [2000000000, "69279037"],
      [20000000000, "65353130"],
    ];
    for (const [seconds, code] of vectors) {
      expect(totpCode(secret, seconds * 1000, 8)).toBe(code);
      // Die 6-stellige Variante ist das Ende derselben Kuerzung.
      expect(totpCode(secret, seconds * 1000, 6)).toBe(code.slice(2));
    }
  });

  it("akzeptiert das Fenster +-1 und nichts darueber hinaus", () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    const now = 1_700_000_000_000;
    const step = Math.floor(now / 30000);
    expect(verifyTotpCode(secret, totpCode(secret, now), now)).toBe(step);
    expect(verifyTotpCode(secret, totpCode(secret, now - 30000), now)).toBe(step - 1);
    expect(verifyTotpCode(secret, totpCode(secret, now + 30000), now)).toBe(step + 1);
    expect(verifyTotpCode(secret, totpCode(secret, now - 90000), now)).toBeNull();
    expect(verifyTotpCode(secret, totpCode(secret, now + 90000), now)).toBeNull();
    expect(verifyTotpCode(secret, "12345", now)).toBeNull();
    expect(verifyTotpCode(secret, "abcdef", now)).toBeNull();
    const code = totpCode(secret, now);
    expect(verifyTotpCode(secret, `${code.slice(0, 3)} ${code.slice(3)}`, now)).toBe(step);
  });

  it("baut eine otpauth-URI", () => {
    const uri = buildOtpauthUri({ secret: "JBSWY3DPEHPK3PXP", accountName: "admin@example.com", issuer: "Mein Shop" });
    const url = new URL(uri);
    expect(uri.startsWith("otpauth://totp/Mein%20Shop:admin%40example.com?")).toBe(true);
    expect(url.searchParams.get("secret")).toBe("JBSWY3DPEHPK3PXP");
    expect(url.searchParams.get("issuer")).toBe("Mein Shop");
    expect(url.searchParams.get("algorithm")).toBe("SHA1");
    expect(url.searchParams.get("digits")).toBe("6");
    expect(url.searchParams.get("period")).toBe("30");
  });
});

describe("Anfragekontext", () => {
  it("wertet x-forwarded-for und x-real-ip nur mit TRUST_PROXY=true aus", async () => {
    h.headers.set("x-forwarded-for", "203.0.113.7, 10.0.0.1");
    expect(await getClientIp()).toBe("unknown");
    // Ohne Proxy kann der Client x-real-ip frei setzen: der Header zaehlt nicht.
    h.headers.set("x-real-ip", "198.51.100.4");
    expect(await getClientIp()).toBe("unknown");
    vi.stubEnv("TRUST_PROXY", "true");
    expect(await getClientIp()).toBe("203.0.113.7");
    h.headers.set("x-forwarded-for", "nicht-eine-ip");
    expect(await getClientIp()).toBe("198.51.100.4");
    h.headers.set("x-forwarded-for", "[2001:DB8::1]:443");
    expect(await getClientIp()).toBe("2001:db8::1");
    h.headers.set("x-forwarded-for", "::ffff:192.0.2.9");
    expect(await getClientIp()).toBe("192.0.2.9");
  });

  it("assertSameOrigin vergleicht Origin und Host mit APP_URL", () => {
    vi.stubEnv("APP_URL", "https://shop.example.com");
    const req = (method: string, headers: Record<string, string>) => new Request("https://shop.example.com/api/x", { method, headers });
    expect(codeOf(() => assertSameOrigin(req("POST", { origin: "https://shop.example.com", host: "shop.example.com" })))).toBe("no_error");
    expect(codeOf(() => assertSameOrigin(req("POST", { referer: "https://shop.example.com/de/account" })))).toBe("no_error");
    expect(codeOf(() => assertSameOrigin(req("GET", {})))).toBe("no_error");
    expect(codeOf(() => assertSameOrigin(req("POST", { origin: "https://evil.example" })))).toBe("csrf_failed");
    expect(codeOf(() => assertSameOrigin(req("POST", { origin: "http://shop.example.com" })))).toBe("csrf_failed");
    expect(codeOf(() => assertSameOrigin(req("POST", { origin: "null" })))).toBe("csrf_failed");
    expect(codeOf(() => assertSameOrigin(req("DELETE", {})))).toBe("csrf_failed");
    expect(codeOf(() => assertSameOrigin(req("POST", { origin: "https://shop.example.com", host: "andere.example" })))).toBe("csrf_failed");
    // Ein Referer von fremder Seite hilft nicht, wenn Origin fehlt.
    expect(codeOf(() => assertSameOrigin(req("POST", { referer: "https://evil.example/shop.example.com" })))).toBe("csrf_failed");
  });

  it("Session-Cookie: __Host-Praefix und secure nur in Produktion", () => {
    expect(sessionCookieName()).toBe("session");
    expect(sessionCookieOptions(60)).toEqual({ httpOnly: true, secure: false, sameSite: "lax", path: "/", maxAge: 60 });
    vi.stubEnv("NODE_ENV", "production");
    expect(sessionCookieName()).toBe("__Host-session");
    expect(sessionCookieOptions(60)).toEqual({ httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 60 });
  });
});

describe("Audit-Daten", () => {
  it("maskiert Geheimnisse rekursiv und laesst fachliche Felder lesbar", () => {
    const clean = sanitizeAuditData({
      password: "hunter2",
      newPassword: "x",
      discountCode: "SOMMER10",
      nested: { apiToken: "t", api_key: "k", list: [{ totpSecret: "s", ok: 1 }], when: new Date("2026-01-02T03:04:05Z") },
      Authorization: "Bearer abc",
      passwordHash: "scrypt$...",
      amountCents: 1299,
    });
    expect(clean).toEqual({
      password: "[redacted]",
      newPassword: "[redacted]",
      discountCode: "SOMMER10",
      nested: { apiToken: "[redacted]", api_key: "[redacted]", list: [{ totpSecret: "[redacted]", ok: 1 }], when: "2026-01-02T03:04:05.000Z" },
      Authorization: "[redacted]",
      passwordHash: "[redacted]",
      amountCents: 1299,
    });
    expect(JSON.stringify(clean)).not.toContain("hunter2");
  });
});
