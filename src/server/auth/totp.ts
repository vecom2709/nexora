import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { DomainError } from "@/server/contracts";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
const TOTP_WINDOW = 1;

/** RFC 4648 Base32 ohne Padding. */
export function base32Encode(data: Uint8Array): string {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const byte of data) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Akzeptiert Kleinbuchstaben, Leerzeichen, Bindestriche und Padding. Wirft DomainError("invalid_base32"). */
export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[\s-]/g, "").replace(/=+$/, "");
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx < 0) throw new DomainError("invalid_base32", "Ungueltiges Base32-Zeichen.");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(bytes);
}

/** HOTP nach RFC 4226 (HMAC-SHA-1, dynamische Kuerzung). */
export function hotp(key: Uint8Array, counter: number, digits: number = TOTP_DIGITS): string {
  if (!Number.isSafeInteger(counter) || counter < 0) throw new DomainError("invalid_input", "Ungueltiger Zaehler.");
  if (!Number.isInteger(digits) || digits < 6 || digits > 8) throw new DomainError("invalid_input", "Ungueltige Stellenzahl.");
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", key).update(message).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return (binary % 10 ** digits).toString().padStart(digits, "0");
}

export function totpStep(timeMs: number = Date.now()): number {
  return Math.floor(timeMs / 1000 / TOTP_PERIOD_SECONDS);
}

/** TOTP nach RFC 6238 fuer ein Base32-Geheimnis. */
export function totpCode(secretBase32: string, timeMs: number = Date.now(), digits: number = TOTP_DIGITS): string {
  return hotp(base32Decode(secretBase32), totpStep(timeMs), digits);
}

/**
 * Prueft einen 6-stelligen Code im Fenster +-1 Zeitschritt.
 * Liefert den passenden Zeitschritt (fuer den Replay-Schutz) oder null.
 */
export function verifyTotpCode(secretBase32: string, code: string, timeMs: number = Date.now()): number | null {
  const normalized = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(normalized)) return null;
  const key = base32Decode(secretBase32);
  const current = totpStep(timeMs);
  const given = Buffer.from(normalized, "ascii");
  let matched: number | null = null;
  // Alle Kandidaten pruefen, damit die Laufzeit nicht vom Treffer abhaengt.
  for (let offset = -TOTP_WINDOW; offset <= TOTP_WINDOW; offset++) {
    const step = current + offset;
    if (step < 0) continue;
    const expected = Buffer.from(hotp(key, step, TOTP_DIGITS), "ascii");
    if (timingSafeEqual(expected, given) && matched === null) matched = step;
  }
  return matched;
}

/** 160-Bit-Geheimnis (Empfehlung RFC 4226), Base32-kodiert. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** otpauth-URI fuer Authenticator-Apps (QR-Code). */
export function buildOtpauthUri(input: { secret: string; accountName: string; issuer: string }): string {
  const issuer = input.issuer.replace(/:/g, " ").trim() || "Shop";
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(input.accountName)}`;
  const params = new URLSearchParams({
    secret: input.secret,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
