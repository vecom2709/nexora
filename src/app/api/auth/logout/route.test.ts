import { beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@/server/contracts";

const ORIGIN = "https://shop.example";

const auth = vi.hoisted(() => ({
  logout: vi.fn(async () => {}),
  rateLimit: vi.fn(async (_key: string, _limit: number, _window: number) => {}),
}));

vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://shop.example", TRUST_PROXY: "false", NODE_ENV: "test" }) }));

vi.mock("@/server/auth", () => ({
  logout: auth.logout,
  rateLimit: auth.rateLimit,
  clientIpFromHeaders: () => "unknown",
  // Wie das Original: Herkunft muss der eigenen entsprechen.
  assertSameOrigin: (request: Request) => {
    if (request.headers.get("origin") !== "https://shop.example") throw new DomainError("csrf_failed");
  },
}));

import { POST } from "./route";

function post(fields: Record<string, string>, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}/api/auth/logout`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields).toString(),
  });
}

describe("POST /api/auth/logout", () => {
  beforeEach(() => {
    auth.logout.mockClear();
    auth.rateLimit.mockReset();
    auth.rateLimit.mockResolvedValue(undefined);
  });

  it("lehnt Anfragen fremder Herkunft ab und meldet nicht ab", async () => {
    const response = await POST(post({ locale: "de" }, { origin: "https://evil.example" }));
    expect(response.status).toBe(403);
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it("meldet ab und leitet zur Startseite der Sprache aus dem Formular", async () => {
    const response = await POST(post({ locale: "de" }, { referer: `${ORIGIN}/de/account` }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/de`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });

  it("nimmt ohne Formularfeld die Sprache aus dem Referer, sonst die Standardsprache", async () => {
    const fromReferer = await POST(post({}, { referer: `${ORIGIN}/fr/account/orders` }));
    expect(fromReferer.headers.get("location")).toBe(`${ORIGIN}/fr`);
    const fallback = await POST(post({ locale: "xx" }));
    expect(fallback.headers.get("location")).toBe(`${ORIGIN}/it`);
  });

  it("leitet aus der Verwaltung zur Verwaltungsanmeldung (Formularfeld oder Referer)", async () => {
    const byField = await POST(post({ from: "admin" }));
    expect(byField.headers.get("location")).toBe(`${ORIGIN}/admin/login`);
    const byReferer = await POST(post({}, { referer: `${ORIGIN}/admin/orders` }));
    expect(byReferer.headers.get("location")).toBe(`${ORIGIN}/admin/login`);
    const foreignReferer = await POST(post({ locale: "en" }, { referer: "https://evil.example/admin" }));
    expect(foreignReferer.headers.get("location")).toBe(`${ORIGIN}/en`);
  });

  it("uebernimmt kein Ziel aus der Anfrage (kein Open Redirect)", async () => {
    const response = await POST(post({ locale: "de", next: "https://evil.example", redirect: "//evil.example", from: "https://evil.example" }));
    expect(new URL(response.headers.get("location") ?? "").origin).toBe(ORIGIN);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/de`);
  });

  it("antwortet bei ueberschrittenem Limit mit 429 und meldet nicht ab", async () => {
    auth.rateLimit.mockRejectedValueOnce(new DomainError("rate_limited"));
    const response = await POST(post({ locale: "de" }));
    expect(response.status).toBe(429);
    expect(auth.logout).not.toHaveBeenCalled();
  });
});
