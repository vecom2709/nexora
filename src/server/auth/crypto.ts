import "server-only";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { appSecret } from "@/lib/env";
import { DomainError } from "@/server/contracts";

const VERSION = "v1";
const HKDF_INFO = "eu-dropship-commerce/secret-encryption/v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

let cachedKey: { secret: string; key: Buffer } | null = null;

/** Leitet den AES-Schluessel per HKDF-SHA256 aus APP_SECRET ab (je Geheimnis einmal). */
function encryptionKey(): Buffer {
  const secret = appSecret();
  if (cachedKey && cachedKey.secret === secret) return cachedKey.key;
  const key = Buffer.from(hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.alloc(0), Buffer.from(HKDF_INFO, "utf8"), 32));
  cachedKey = { secret, key };
  return key;
}

/** SHA-256 (hex) fuer Tokens, die nur gehasht gespeichert werden. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Kryptografisch zufaelliges URL-sicheres Token (base64url). */
export function randomToken(bytes = 32): string {
  if (!Number.isInteger(bytes) || bytes < 16 || bytes > 1024) {
    throw new DomainError("invalid_input", "Tokenlaenge muss zwischen 16 und 1024 Byte liegen.");
  }
  return randomBytes(bytes).toString("base64url");
}

/** AES-256-GCM; Ausgabe "v1.<iv>.<tag>.<cipher>" (base64url). */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64url"), tag.toString("base64url"), data.toString("base64url")].join(".");
}

function formatError(): DomainError {
  return new DomainError("decrypt_failed", "Unbekanntes Format des verschluesselten Werts.");
}

/** Wirft DomainError("decrypt_failed") bei falschem Format, falschem Schluessel oder Manipulation. */
export function decryptSecret(encrypted: string): string {
  const parts = encrypted.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) throw formatError();
  const [, ivPart, tagPart, dataPart] = parts as [string, string, string, string];
  const b64url = /^[A-Za-z0-9_-]*$/;
  if (!b64url.test(ivPart) || !b64url.test(tagPart) || !b64url.test(dataPart)) throw formatError();
  const iv = Buffer.from(ivPart, "base64url");
  const tag = Buffer.from(tagPart, "base64url");
  const data = Buffer.from(dataPart, "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw formatError();
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv, { authTagLength: TAG_BYTES });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    throw new DomainError("decrypt_failed", "Entschluesselung fehlgeschlagen (Schluessel falsch oder Daten veraendert).");
  }
}
