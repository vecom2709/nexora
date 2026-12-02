import "server-only";
import { isIP } from "node:net";
import { headers } from "next/headers";
import { env } from "@/lib/env";
import { DomainError } from "@/server/contracts";

export const UNKNOWN_IP = "unknown";

function trustProxy(): boolean {
  return env().TRUST_PROXY === "true";
}

/** Bereinigt einen Header-Wert zu einer gueltigen IP-Adresse oder null. */
export function normalizeIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(value);
  if (bracketed?.[1]) value = bracketed[1];
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(value)) value = value.slice(0, value.lastIndexOf(":"));
  if (value.toLowerCase().startsWith("::ffff:") && isIP(value.slice(7)) === 4) value = value.slice(7);
  return isIP(value) ? value.toLowerCase() : null;
}

/** Ermittelt die Client-IP aus Header-Werten (ohne Next-Abhaengigkeit, z. B. fuer request.headers im Route-Handler). */
export function clientIpFromHeaders(get: (name: string) => string | null): string {
  // Ohne vorgeschalteten Proxy kann der Client beide Header frei setzen; sie zaehlen nur mit TRUST_PROXY=true.
  if (!trustProxy()) return UNKNOWN_IP;
  return normalizeIp(get("x-forwarded-for")?.split(",")[0]) ?? normalizeIp(get("x-real-ip")) ?? UNKNOWN_IP;
}

/**
 * Client-IP der aktuellen Anfrage. x-forwarded-for und x-real-ip werden nur ausgewertet, wenn TRUST_PROXY=true
 * gesetzt ist (die Anwendung steht dann hinter einem Proxy, der die Header setzt bzw. ueberschreibt); sonst "unknown".
 */
export async function getClientIp(): Promise<string> {
  const h = await headers();
  return clientIpFromHeaders((name) => h.get(name));
}

export async function getUserAgent(): Promise<string | null> {
  const h = await headers();
  const ua = h.get("user-agent");
  return ua ? ua.slice(0, 300) : null;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function originOf(value: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * CSRF-Schutz fuer Route-Handler, die das Session-Cookie auswerten: zustandsaendernde Anfragen
 * muessen von der eigenen Herkunft (APP_URL) stammen. Wirft DomainError("csrf_failed").
 * Server Actions prueft Next selbst.
 */
export function assertSameOrigin(request: Request): void {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return;
  const expected = new URL(env().APP_URL);
  const originHeader = request.headers.get("origin");
  const source = originHeader !== null ? originOf(originHeader) : originOf(request.headers.get("referer"));
  if (source === null || source !== expected.origin) {
    throw new DomainError("csrf_failed", "Anfrage stammt nicht von der eigenen Herkunft.");
  }
  // Der angesprochene Host muss ebenfalls der konfigurierte sein (hinter einem Proxy: x-forwarded-host).
  const forwardedHost = trustProxy() ? request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() : undefined;
  const host = forwardedHost || request.headers.get("host");
  if (host && host.toLowerCase() !== expected.host.toLowerCase()) {
    throw new DomainError("csrf_failed", "Host der Anfrage passt nicht zu APP_URL.");
  }
}
