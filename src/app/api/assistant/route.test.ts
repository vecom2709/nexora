import { beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@/server/contracts";

const state = vi.hoisted(() => ({
  sameOrigin: true,
  limited: false,
  limitedKey: null as string | null,
  limitKeys: [] as string[],
  user: null as { id: string; email: string } | null,
  asked: [] as unknown[],
  escalated: [] as unknown[],
  audits: [] as unknown[],
}));

vi.mock("@/server/auth", () => ({
  assertSameOrigin: () => {
    if (!state.sameOrigin) throw new DomainError("csrf_failed");
  },
  clientIpFromHeaders: () => "unknown",
  getCurrentUser: async () => state.user,
  rateLimit: async (key: string) => {
    state.limitKeys.push(key);
    if (state.limited || key === state.limitedKey) throw new DomainError("rate_limited");
  },
}));
vi.mock("@/server/auth/audit", () => ({
  writeAudit: async (entry: unknown) => {
    state.audits.push(entry);
  },
}));
vi.mock("@/server/assistant", () => ({
  answerQuestion: async (question: string, locale: string, context: unknown) => {
    state.asked.push({ question, locale, context });
    return { answer: "ok", sources: [], escalate: false, intent: "faq", language: "en", needsVerification: false, links: [], ticketNumber: null };
  },
  escalateConversation: async (input: unknown) => {
    state.escalated.push(input);
    return { ticketId: "00000000-0000-4000-8000-000000000001", number: "T-2026-000001", answer: "forwarded" };
  },
}));

import { POST } from "./route";

function request(body: unknown, init: { raw?: string } = {}): Request {
  return new Request("http://localhost:3000/api/assistant", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: init.raw ?? JSON.stringify(body),
  });
}

beforeEach(() => {
  state.sameOrigin = true;
  state.limited = false;
  state.limitedKey = null;
  state.limitKeys.length = 0;
  state.user = null;
  state.asked.length = 0;
  state.escalated.length = 0;
  state.audits.length = 0;
});

describe("POST /api/assistant", () => {
  it("beantwortet gueltige Fragen und reicht Bestellnummer/E-Mail und Konto weiter", async () => {
    state.user = { id: "11111111-1111-4111-8111-111111111111", email: "kunde@example.com" };
    const response = await POST(request({ action: "ask", question: "Wo ist mein Paket?", locale: "de", orderNumber: "O-2026-000001", email: "kunde@example.com" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ ok: true, data: { answer: "ok" } });
    expect(state.asked).toEqual([{ question: "Wo ist mein Paket?", locale: "de", context: { userId: state.user.id, orderNumber: "O-2026-000001", orderEmail: "kunde@example.com", orderAccessToken: null } }]);
  });

  it("reicht den Bestell-Zugriffstoken weiter und begrenzt Anfragen je Bestellnummer unabhaengig von der IP", async () => {
    const token = "t".repeat(32);
    await POST(request({ action: "ask", question: "Wo ist mein Paket?", locale: "de", orderNumber: "o-2026-000007", orderAccessToken: token }));
    expect(state.asked[0]).toMatchObject({ context: { orderNumber: "o-2026-000007", orderAccessToken: token } });
    expect(state.limitKeys).toContain("api:assistant:ask:order:O-2026-000007");

    state.limitedKey = "api:assistant:ask:order:O-2026-000007";
    const limited = await POST(request({ action: "ask", question: "Wo ist mein Paket?", locale: "de", orderNumber: "O-2026-000007", email: "opfer@example.com" }));
    expect(limited.status).toBe(429);
    expect(state.asked).toHaveLength(1);
  });

  it("weist fremde Herkunft, ungueltiges JSON, unbekannte Sprachen und zu grosse Anfragen ab", async () => {
    state.sameOrigin = false;
    expect((await POST(request({ action: "ask", question: "x", locale: "de" }))).status).toBe(403);
    state.sameOrigin = true;
    expect((await POST(request(null, { raw: "{kaputt" }))).status).toBe(400);
    expect((await POST(request({ action: "ask", question: "x", locale: "ru" }))).status).toBe(400);
    expect((await POST(request({ action: "ask", question: "x".repeat(20_000), locale: "de" }))).status).toBe(413);
    expect(state.asked).toHaveLength(0);
  });

  it("meldet das Rate-Limit mit 429", async () => {
    state.limited = true;
    const response = await POST(request({ action: "ask", question: "Hallo", locale: "it" }));
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ ok: false, code: "rate_limited" });
  });

  it("Eskalation: Gaeste brauchen eine gueltige E-Mail, Bots (Honeypot) werden abgewiesen, Erfolg wird protokolliert", async () => {
    expect((await POST(request({ action: "escalate", locale: "de", message: "Bitte helfen" }))).status).toBe(400);
    expect((await POST(request({ action: "escalate", locale: "de", message: "Bitte helfen", email: "a@example.com", website: "spam" }))).status).toBe(400);
    const ok = await POST(request({ action: "escalate", locale: "de", message: "Bitte helfen", email: "a@example.com" }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, data: { ticketNumber: "T-2026-000001", answer: "forwarded" } });
    expect(state.escalated).toHaveLength(1);
    expect(state.audits).toEqual([expect.objectContaining({ action: "service.chat_escalated", entity: "support_ticket" })]);
  });

  it("angemeldet wird die Konto-E-Mail verwendet", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", email: "konto@example.com" };
    await POST(request({ action: "escalate", locale: "en", message: "Need help", email: "andere@example.com" }));
    expect(state.escalated[0]).toMatchObject({ email: "konto@example.com", userId: state.user.id });
  });
});
