import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { appSecret } from "@/lib/env";

/**
 * Abmeldetoken fuer Werbemails.
 *
 * Das Double-Opt-in-Token (Zufall, nur gehasht in marketing_consents.token_hash) ist nach dem Versand der
 * Bestaetigungsmail nicht mehr im Klartext bekannt. Jede spaetere Werbemail braucht trotzdem einen
 * funktionierenden Abmeldelink – dafuer ein signiertes Token "<consentId>.<hmac>" (HMAC-SHA256 mit einem aus
 * APP_SECRET abgeleiteten Schluessel). Es verraet nichts ausser der Einwilligungs-ID und ist nicht faelschbar.
 */

const HKDF_INFO = "nexora/marketing-unsubscribe/v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let cached: { secret: string; key: Buffer } | null = null;

function key(): Buffer {
  const secret = appSecret();
  if (cached && cached.secret === secret) return cached.key;
  const derived = Buffer.from(hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.alloc(0), Buffer.from(HKDF_INFO, "utf8"), 32));
  cached = { secret, key: derived };
  return derived;
}

function mac(consentId: string): string {
  return createHmac("sha256", key()).update(consentId.toLowerCase(), "utf8").digest("base64url");
}

export function signUnsubscribeToken(consentId: string): string {
  return `${consentId.toLowerCase()}.${mac(consentId)}`;
}

/** true, wenn das Token wie ein signiertes Abmeldetoken aussieht (Double-Opt-in-Tokens enthalten keinen Punkt). */
export function isSignedUnsubscribeToken(token: string): boolean {
  return token.includes(".");
}

/** Liefert die Einwilligungs-ID eines gueltig signierten Tokens, sonst null. */
export function verifyUnsubscribeToken(token: string): string | null {
  const [id, signature, ...rest] = token.split(".");
  if (!id || !signature || rest.length > 0 || !UUID.test(id)) return null;
  const expected = Buffer.from(mac(id), "utf8");
  const given = Buffer.from(signature, "utf8");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return id.toLowerCase();
}
