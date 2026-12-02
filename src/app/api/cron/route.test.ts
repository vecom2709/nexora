import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ runDueJobs: vi.fn(), scheduleRecurring: vi.fn() }));
vi.mock("@/server/jobs", () => ({ runDueJobs: mocks.runDueJobs, scheduleRecurring: mocks.scheduleRecurring }));

import { GET, POST } from "./route";

const SECRET = "ein-langes-cron-geheimnis-123";

function request(method: "GET" | "POST", authorization?: string): Request {
  return new Request("https://shop.example/api/cron", { method, headers: authorization ? { authorization } : {} });
}

beforeEach(() => {
  mocks.runDueJobs.mockReset().mockResolvedValue(3);
  mocks.scheduleRecurring.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  process.env.CRON_SECRET = SECRET;
});

describe("/api/cron", () => {
  it("antwortet ohne gesetztes CRON_SECRET immer mit 503", async () => {
    for (const value of [undefined, ""]) {
      if (value === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = value;
      for (const auth of [undefined, "Bearer ", "Bearer undefined", `Bearer ${SECRET}`]) {
        const res = await GET(request("GET", auth));
        expect(res.status).toBe(503);
      }
    }
    expect(mocks.runDueJobs).not.toHaveBeenCalled();
    expect(mocks.scheduleRecurring).not.toHaveBeenCalled();
  });

  it("lehnt fehlende oder falsche Anmeldedaten mit 401 ab", async () => {
    const attempts = [undefined, "", "Bearer", "Bearer ", "Bearer falsch", `Bearer ${SECRET}x`, `Bearer ${SECRET.slice(0, -1)}`, `Basic ${SECRET}`, SECRET, `bearer ${SECRET}`];
    for (const auth of attempts) {
      for (const handler of [GET, POST]) {
        const res = await handler(request("POST", auth));
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({ ok: false, error: "unauthorized" });
      }
    }
    expect(mocks.runDueJobs).not.toHaveBeenCalled();
    expect(mocks.scheduleRecurring).not.toHaveBeenCalled();
  });

  it("fuehrt mit gueltigem Geheimnis Einplanung und Jobs aus (GET und POST)", async () => {
    for (const [handler, method] of [[GET, "GET"], [POST, "POST"]] as const) {
      const res = await handler(request(method, `Bearer ${SECRET}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ ok: true, scheduled: true, processed: 3 });
    }
    expect(mocks.scheduleRecurring).toHaveBeenCalledTimes(2);
    expect(mocks.runDueJobs).toHaveBeenCalledTimes(2);
    expect(mocks.runDueJobs).toHaveBeenCalledWith({ limit: 25, workerId: "cron" });
  });

  it("verarbeitet Jobs auch dann, wenn die Einplanung scheitert, und meldet 500", async () => {
    mocks.scheduleRecurring.mockRejectedValue(new Error("Feed kaputt"));
    const res = await POST(request("POST", `Bearer ${SECRET}`));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ ok: false, scheduled: false, processed: 3 });
    expect(mocks.runDueJobs).toHaveBeenCalledTimes(1);
  });

  it("meldet 500 ohne Interna, wenn die Verarbeitung scheitert", async () => {
    mocks.runDueJobs.mockRejectedValue(new Error("DB-Passwort falsch: geheim"));
    const res = await GET(request("GET", `Bearer ${SECRET}`));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("geheim");
  });
});
