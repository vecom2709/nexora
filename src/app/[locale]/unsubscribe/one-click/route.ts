import { z } from "zod";
import { DomainError } from "@/server/contracts";
import { clientIpFromHeaders, rateLimit } from "@/server/auth";
import { writeAudit } from "@/server/auth/audit";
import { withdrawConsent } from "@/server/marketing";

/**
 * One-Click-Abmeldung nach RFC 8058 (Kopfzeilen List-Unsubscribe / List-Unsubscribe-Post jeder Werbemail).
 *
 * Bewusst ohne Anmeldung und ohne Same-Origin-Pruefung: Der POST kommt vom Mailanbieter des Empfaengers.
 * Berechtigung = gueltig signiertes bzw. gehashtes Token aus der Mail; Rate-Limit je IP.
 * Der Rumpf muss "List-Unsubscribe=One-Click" enthalten (RFC 8058, Abschnitt 3.1).
 */

export const dynamic = "force-dynamic";

const tokenSchema = z.string().trim().min(16).max(300);

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  const ip = clientIpFromHeaders((name) => request.headers.get(name));
  try {
    await rateLimit(`marketing:one-click:ip:${ip}`, 60, 3600);
  } catch (err) {
    if (err instanceof DomainError && err.code === "rate_limited") return text(429, "Too many requests");
    throw err;
  }

  const token = tokenSchema.safeParse(new URL(request.url).searchParams.get("token") ?? "");
  if (!token.success) return text(400, "Invalid token");
  const body = await request.text().catch(() => "");
  if (!new URLSearchParams(body).has("List-Unsubscribe")) return text(400, "Missing List-Unsubscribe=One-Click");

  try {
    const { withdrawn } = await withdrawConsent({ token: token.data });
    await writeAudit({ action: "marketing.consent.withdrawn", entity: "marketing_consent", data: { via: "one_click", withdrawn }, ip });
    return text(200, "Unsubscribed");
  } catch (err) {
    if (err instanceof DomainError && err.code === "consent_not_found") return text(404, "Unknown token");
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", msg: "one_click_unsubscribe_failed", error: err instanceof Error ? err.message : String(err) }));
    return text(500, "Error");
  }
}
