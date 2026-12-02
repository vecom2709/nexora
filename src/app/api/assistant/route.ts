import { z } from "zod";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { answerQuestion, escalateConversation } from "@/server/assistant";
import { assertSameOrigin, clientIpFromHeaders, getCurrentUser, rateLimit } from "@/server/auth";
import { writeAudit } from "@/server/auth/audit";
import { DomainError } from "@/server/contracts";

/**
 * Chat-Assistent des Shops (POST, JSON).
 * - action "ask": Frage beantworten (FAQ, Bestell-/Versandstatus nach Verifikation, Retourenanfrage).
 * - action "escalate": Gespraech als Ticket an den Kundenservice weiterleiten.
 * Schutz: gleiche Herkunft (CSRF, die Sitzung wird ausgewertet), Groessenlimit, zod-Validierung,
 * Rate-Limit je IP und global. Antworten werden nie zwischengespeichert.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;
const ORDER_ASKS_PER_HOUR = 20;
const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff" } as const;

const askSchema = z.object({
  action: z.literal("ask"),
  question: z.string().max(1000),
  locale: z.enum(SUPPORTED_LOCALES),
  orderNumber: z.string().trim().max(40).optional(),
  email: z.string().trim().max(320).optional(),
  /** Zugriffstoken der Bestellung (Link aus der Bestellbestaetigung) - fuer Gaeste der einzige Besitznachweis. */
  orderAccessToken: z.string().min(16).max(256).optional(),
});

const escalateSchema = z.object({
  action: z.literal("escalate"),
  locale: z.enum(SUPPORTED_LOCALES),
  email: z.string().trim().max(320).optional(),
  message: z.string().trim().min(3).max(3000),
  orderNumber: z.string().trim().max(40).optional(),
  transcript: z
    .array(z.object({ role: z.enum(["customer", "assistant"]), text: z.string().max(2000) }))
    .max(20)
    .optional(),
  /** Unsichtbares Feld gegen einfache Bots: muss leer bleiben. */
  website: z.string().max(200).optional(),
});

const requestSchema = z.discriminatedUnion("action", [askSchema, escalateSchema]);

function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: HEADERS });
}

async function limit(scope: string, ip: string, perIp: number, windowSeconds: number): Promise<void> {
  // Ohne erkennbare IP (kein vertrauenswuerdiger Proxy) teilen sich alle einen Zaehler; dann grosszuegiger.
  await rateLimit(`api:assistant:${scope}:ip:${ip}`, ip === "unknown" ? perIp * 20 : perIp, windowSeconds);
  await rateLimit(`api:assistant:${scope}:global`, perIp * 100, windowSeconds);
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
  } catch (error) {
    if (error instanceof DomainError) return json(403, { ok: false, code: "csrf_failed" });
    throw error;
  }

  const length = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return json(413, { ok: false, code: "validation" });
  let raw: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return json(413, { ok: false, code: "validation" });
    raw = JSON.parse(text);
  } catch {
    return json(400, { ok: false, code: "validation" });
  }
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) return json(400, { ok: false, code: "validation" });

  const ip = clientIpFromHeaders((name) => request.headers.get(name));
  try {
    const user = await getCurrentUser();
    const input = parsed.data;

    if (input.action === "ask") {
      await limit("ask", ip, 30, 5 * 60);
      // Zusaetzlich je Bestellnummer (unabhaengig von der IP): erschwert verteiltes Durchprobieren.
      if (input.orderNumber) await rateLimit(`api:assistant:ask:order:${input.orderNumber.toUpperCase()}`, ORDER_ASKS_PER_HOUR, 60 * 60);
      const result = await answerQuestion(input.question, input.locale, {
        userId: user?.id ?? null,
        orderNumber: input.orderNumber || null,
        orderEmail: input.email || null,
        orderAccessToken: input.orderAccessToken || null,
      });
      if (result.ticketNumber && result.intent === "return") {
        await writeAudit({
          action: "service.chat_return_request",
          entity: "support_ticket",
          entityId: result.ticketNumber,
          data: { locale: input.locale, signedIn: user !== null },
          actorId: user?.id ?? null,
          actorEmail: user?.email ?? null,
          ip: ip === "unknown" ? null : ip,
        });
      }
      return json(200, { ok: true, data: result });
    }

    // Eskalation: legt ein Ticket an und verschickt eine Bestaetigung - daher deutlich strenger begrenzt.
    if (input.website) return json(400, { ok: false, code: "validation" });
    await limit("escalate", ip, 5, 60 * 60);
    const email = user?.email ?? input.email ?? "";
    if (!z.email().safeParse(email).success) return json(400, { ok: false, code: "validation", field: "email" });
    const created = await escalateConversation({
      email,
      message: input.message,
      locale: input.locale,
      userId: user?.id ?? null,
      orderNumber: input.orderNumber || null,
      transcript: input.transcript ?? [],
    });
    await writeAudit({
      action: "service.chat_escalated",
      entity: "support_ticket",
      entityId: created.ticketId,
      data: { number: created.number, locale: input.locale, signedIn: user !== null },
      actorId: user?.id ?? null,
      actorEmail: user?.email ?? null,
      ip: ip === "unknown" ? null : ip,
    });
    return json(200, { ok: true, data: { ticketNumber: created.number, answer: created.answer } });
  } catch (error) {
    if (error instanceof DomainError) {
      if (error.code === "rate_limited") return json(429, { ok: false, code: "rate_limited" });
      if (error.code === "validation" || error.code === "order_not_found") return json(400, { ok: false, code: error.code });
    }
    if (error instanceof z.ZodError) return json(400, { ok: false, code: "validation" });
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", msg: "assistant_request_failed", error: error instanceof Error ? error.message.slice(0, 300) : "unknown" }));
    return json(500, { ok: false, code: "internal" });
  }
}
