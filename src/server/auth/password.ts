import "server-only";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { DomainError } from "@/server/contracts";
import type { UserRole } from "./shared";
import { isBackofficeRole } from "@/lib/permissions";

const SCRYPT_N = 32768; // 2^15
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_BYTES = 64;
const SALT_BYTES = 16;

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MIN_LENGTH_STAFF = 12;
export const PASSWORD_MAX_LENGTH = 200;

type ScryptParams = { N: number; r: number; p: number };

function derive(password: string, salt: Buffer, keyBytes: number, params: ScryptParams): Promise<Buffer> {
  // Node begrenzt den Speicher standardmaessig auf 32 MiB; N=2^15 mit r=8 liegt knapp darueber.
  const maxmem = 128 * params.N * params.r + 128 * params.r * params.p + 4 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, keyBytes, { ...params, maxmem }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

/** Erzeugt "scrypt$N$r$p$salt$hash" (Salt und Hash base64). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt, KEY_BYTES, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return ["scrypt", SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString("base64"), key.toString("base64")].join("$");
}

type ParsedHash = ScryptParams & { salt: Buffer; hash: Buffer };

function parseHash(stored: string): ParsedHash | null {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [, nRaw, rRaw, pRaw, saltRaw, hashRaw] = parts as [string, string, string, string, string, string];
  if (!/^\d{1,8}$/.test(nRaw) || !/^\d{1,3}$/.test(rRaw) || !/^\d{1,3}$/.test(pRaw)) return null;
  const N = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  // Parametergrenzen: ein manipulierter Datenbankwert darf den Server nicht ueberlasten.
  if (N < 1024 || N > 1 << 18 || (N & (N - 1)) !== 0 || r < 1 || r > 16 || p < 1 || p > 4) return null;
  const salt = Buffer.from(saltRaw, "base64");
  const hash = Buffer.from(hashRaw, "base64");
  if (salt.length < 8 || salt.length > 64 || hash.length < 32 || hash.length > 128) return null;
  return { N, r, p, salt, hash };
}

/** Zeitkonstanter Vergleich. Unlesbare oder fremde Hashformate ergeben false. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const key = await derive(password, parsed.salt, parsed.hash.length, parsed);
  return key.length === parsed.hash.length && timingSafeEqual(key, parsed.hash);
}

/** true, wenn der gespeicherte Hash nicht den aktuellen Parametern entspricht. */
export function needsRehash(stored: string): boolean {
  const parsed = parseHash(stored);
  if (!parsed) return true;
  return (
    parsed.N !== SCRYPT_N ||
    parsed.r !== SCRYPT_R ||
    parsed.p !== SCRYPT_P ||
    parsed.salt.length !== SALT_BYTES ||
    parsed.hash.length !== KEY_BYTES
  );
}

let dummyHash: Promise<string> | null = null;

/**
 * Fuehrt eine vollwertige scrypt-Berechnung gegen einen Zufalls-Hash aus, damit die Antwortzeit
 * bei unbekannter E-Mail der bei falschem Passwort entspricht. Ergebnis ist immer false.
 */
export async function dummyVerify(password: string): Promise<false> {
  dummyHash ??= hashPassword(randomBytes(24).toString("base64"));
  await verifyPassword(password, await dummyHash);
  return false;
}

/** Passwortregeln: 10-200 Zeichen (Backoffice-Rollen mindestens 12), nicht identisch mit der E-Mail-Adresse. */
export function assertPasswordPolicy(password: string, ctx: { email?: string | null; role?: UserRole } = {}): void {
  const minLength = ctx.role !== undefined && isBackofficeRole(ctx.role) ? PASSWORD_MIN_LENGTH_STAFF : PASSWORD_MIN_LENGTH;
  const length = [...password].length;
  if (length < minLength) {
    throw new DomainError("weak_password", `Passwort braucht mindestens ${minLength} Zeichen.`, { reason: "too_short", minLength });
  }
  if (length > PASSWORD_MAX_LENGTH) {
    throw new DomainError("weak_password", `Passwort darf hoechstens ${PASSWORD_MAX_LENGTH} Zeichen haben.`, {
      reason: "too_long",
      maxLength: PASSWORD_MAX_LENGTH,
    });
  }
  if (ctx.email && password.trim().toLowerCase() === ctx.email.trim().toLowerCase()) {
    throw new DomainError("weak_password", "Passwort darf nicht der E-Mail-Adresse entsprechen.", { reason: "same_as_email" });
  }
}
