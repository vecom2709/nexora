import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { emailLog, jobs, settings as settingsTable } from "@/db/schema";
import { updateSettings } from "@/server/settings";
import { listRegisteredJobTypes } from "@/server/jobs";
import { buildTelegramText, redactToken, sanitizeTelegramData, sendTelegramMessage } from "./telegram";
import { adminEmailRecipient, getNotifyStatus, handleTelegramJob, notifyAdmin, sendTestNotification } from "./index";

const TOKEN = "123456:ABC-secret_token";

let db: Db;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  await db.delete(jobs);
  await db.delete(emailLog);
  await db.delete(settingsTable);
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.SMTP_HOST;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Telegram-Datenfilter", () => {
  it("uebernimmt nur Bestellnummer, Betraege, Anzahlen und Statuscodes – keine Kundendaten", () => {
    const safe = sanitizeTelegramData({
      orderNumber: "O-2026-000123",
      totalCents: 4990,
      itemCount: 3,
      status: "paid",
      email: "anna@example.com",
      customerName: "Anna Rossi",
      phone: "+39 333 1234567",
      shippingAddress: { line1: "Via Roma 1" },
      reason: "contatto anna@example.com",
      code: "+39 02 12345678",
      paidAt: new Date("2026-12-01T10:00:00Z"),
      price: 12.5,
    });
    expect(safe).toEqual({ orderNumber: "O-2026-000123", totalCents: 4990, itemCount: 3, status: "paid" });
  });

  it("baut Klartext mit formatierten Betraegen und begrenzt die Laenge", () => {
    const text = buildTelegramText("order_paid", { orderNumber: "O-2026-000001", totalCents: 123456, email: "x@y.z" }, "NEXORA");
    expect(text).toBe("[NEXORA] order paid\norderNumber: O-2026-000001\ntotalCents: 1234,56 EUR");
    expect(text).not.toContain("x@y.z");
    const long = buildTelegramText("x", { subject: "a".repeat(100), reason: "b".repeat(200) }, "S");
    expect(long.length).toBeLessThanOrEqual(4000);
  });

  it("entfernt den Token aus Fehlermeldungen", () => {
    expect(redactToken(`fetch https://api.telegram.org/bot${TOKEN}/sendMessage failed`, TOKEN)).toBe("fetch https://api.telegram.org/bot[redacted]/sendMessage failed");
  });
});

describe("sendTelegramMessage", () => {
  it("sendet an die Bot API und meldet Erfolg", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { ok: true, result: {} }));
    const result = await sendTelegramMessage({ token: TOKEN, chatId: "-100200", text: "hallo" }, fetchMock);
    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(JSON.parse(String(init.body))).toEqual({ chat_id: "-100200", text: "hallo", disable_web_page_preview: true });
  });

  it("kennzeichnet falsche Zugangsdaten als dauerhaft und Rate-Limits mit Wartezeit", async () => {
    const unauthorized = await sendTelegramMessage({ token: TOKEN, chatId: "1", text: "x" }, async () => jsonResponse(401, { ok: false, description: "Unauthorized" }));
    expect(unauthorized).toMatchObject({ ok: false, status: 401, permanent: true, error: "Unauthorized" });
    const limited = await sendTelegramMessage(
      { token: TOKEN, chatId: "1", text: "x" },
      async () => jsonResponse(429, { ok: false, description: "Too Many Requests", parameters: { retry_after: 7 } }),
    );
    expect(limited).toMatchObject({ ok: false, status: 429, permanent: false, retryAfterSeconds: 7 });
  });

  it("gibt bei Netzwerkfehlern keinen Token preis und wirft nie", async () => {
    const result = await sendTelegramMessage({ token: TOKEN, chatId: "1", text: "x" }, async (url) => {
      throw new Error(`connect failed ${url}`);
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).not.toContain(TOKEN);
      expect(result.permanent).toBe(false);
    }
  });

  it("ohne Token oder Chat-ID: nicht verbunden, kein Aufruf", async () => {
    const fetchMock = vi.fn();
    const result = await sendTelegramMessage({ token: "", chatId: "1", text: "x" }, fetchMock);
    expect(result).toMatchObject({ ok: false, error: "not_connected" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("notifyAdmin", () => {
  it("meldet nicht verbundene bzw. ausgeschaltete Kanaele, ohne zu werfen", async () => {
    const result = await notifyAdmin("order_paid", { orderNumber: "O-1" });
    expect(result).toEqual({ telegram: "disabled", email: "not_connected" });
    expect(await db.select().from(jobs)).toHaveLength(0);

    await updateSettings({ notifications: { telegramEnabled: true, telegramChatId: "42" } });
    expect((await notifyAdmin("order_paid", {})).telegram).toBe("not_connected");
  });

  it("reiht E-Mail (admin_alert) und Telegram ohne Kundendaten ein", async () => {
    process.env.TELEGRAM_BOT_TOKEN = TOKEN;
    await updateSettings({ notifications: { telegramEnabled: true, telegramChatId: "42", emailAdmin: "betreiber@example.com" } });
    const result = await notifyAdmin("order_paid", { orderNumber: "O-2026-000009", totalCents: 2500, email: "kunde@example.com" });
    expect(result).toEqual({ telegram: "queued", email: "queued" });

    const rows = await db.select().from(jobs);
    const telegram = rows.find((r) => r.type === "notify.telegram");
    const email = rows.find((r) => r.type === "email.send");
    expect(telegram?.maxAttempts).toBe(6);
    const telegramPayload = telegram?.payload as { kind: string; text: string };
    expect(telegramPayload.kind).toBe("order_paid");
    expect(telegramPayload.text).toContain("O-2026-000009");
    expect(telegramPayload.text).not.toContain("kunde@example.com");
    expect(JSON.stringify(telegram?.payload)).not.toContain(TOKEN);
    expect(email?.payload).toMatchObject({ to: "betreiber@example.com", template: "admin_alert", data: { kind: "order_paid", orderNumber: "O-2026-000009" } });
  });

  it("nutzt Support- bzw. Firmenadresse, wenn keine eigene Adresse gesetzt ist", async () => {
    const settings = await updateSettings({ shop: { supportEmail: "" }, company: { email: "firma@example.com" } });
    expect(adminEmailRecipient(settings)).toBe("firma@example.com");
    const status = await getNotifyStatus();
    expect(status.email).toMatchObject({ recipient: "firma@example.com", source: "companyEmail", smtpConfigured: false });
    expect(status.telegram).toMatchObject({ state: "not_connected", tokenConfigured: false });
  });

  it("ungueltige kind-Werte werden neutralisiert", async () => {
    await updateSettings({ notifications: { emailAdmin: "a@example.com" } });
    await notifyAdmin("<script>", {});
    const [row] = await db.select().from(jobs).where(eq(jobs.type, "email.send"));
    expect((row?.payload as { data: { kind: string } }).data.kind).toBe("notification");
  });
});

describe("Job notify.telegram", () => {
  it("ist registriert", () => {
    expect(listRegisteredJobTypes()).toContain("notify.telegram");
  });

  it("sendet, ueberspringt bei ausgeschaltetem Kanal und wirft bei Fehlern (Wiederholung)", async () => {
    process.env.TELEGRAM_BOT_TOKEN = TOKEN;
    await updateSettings({ notifications: { telegramEnabled: true, telegramChatId: "42" } });
    const fetchMock = vi.fn(async () => jsonResponse(200, { ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await handleTelegramJob({ kind: "x", text: "hallo" })).toBe("sent");

    fetchMock.mockImplementationOnce(async () => jsonResponse(500, { ok: false, description: "Internal" }));
    const error = await handleTelegramJob({ kind: "x", text: "hallo" }).catch((err: unknown) => err as Error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("telegram_send_failed");
    expect((error as Error).message).not.toContain(TOKEN);

    await updateSettings({ notifications: { telegramEnabled: false } });
    expect(await handleTelegramJob({ kind: "x", text: "hallo" })).toBe("skipped");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("Testnachricht", () => {
  it("Telegram: sofortiges Ergebnis, Fehlertext ohne Token", async () => {
    expect((await sendTestNotification("telegram")).status).toBe("not_connected");
    process.env.TELEGRAM_BOT_TOKEN = TOKEN;
    await updateSettings({ notifications: { telegramChatId: "42" } });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(400, { ok: false, description: "Bad Request: chat not found" })));
    const failed = await sendTestNotification("telegram");
    expect(failed).toEqual({ channel: "telegram", status: "failed", detail: "Bad Request: chat not found" });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, { ok: true })));
    expect((await sendTestNotification("telegram")).status).toBe("sent");
  });

  it("E-Mail ohne SMTP: nur protokolliert und als nicht verbunden gemeldet", async () => {
    expect((await sendTestNotification("email")).status).toBe("not_connected");
    await updateSettings({ notifications: { emailAdmin: "betreiber@example.com" } });
    const result = await sendTestNotification("email");
    expect(result).toEqual({ channel: "email", status: "not_connected", detail: "smtp_not_configured" });
    const [log] = await db.select().from(emailLog);
    expect(log).toMatchObject({ template: "admin_alert", status: "logged_only" });
  });
});
