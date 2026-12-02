import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  dateInputValue,
  moneyInputValue,
  parseAbandonedCartForm,
  parseCampaignForm,
  parseDraftForm,
  parseGenerateForm,
  parseNotificationForm,
} from "./form-data";

function form(values: Record<string, string | string[]>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(values)) {
    for (const v of Array.isArray(value) ? value : [value]) fd.append(key, v);
  }
  return fd;
}

function fieldErrors(fn: () => unknown): Record<string, string> {
  try {
    fn();
  } catch (err) {
    if (err instanceof ZodError) return Object.fromEntries(err.issues.map((i) => [i.path.join("."), i.message]));
    throw err;
  }
  return {};
}

const UUID = "3f2b8c1e-9a4d-4e2f-8b7a-1c2d3e4f5a6b";

describe("Kampagnenformular", () => {
  it("wandelt Betrag, Datum und leere Felder um", () => {
    const parsed = parseCampaignForm(
      form({ name: " Winter ", channel: "email", status: "active", discountCodeId: UUID, startsAt: "2026-12-01", endsAt: "2026-12-31", budget: "1.234,50", notes: "" }),
    );
    expect(parsed).toEqual({
      name: "Winter",
      channel: "email",
      status: "active",
      discountCodeId: UUID,
      startsAt: new Date("2026-12-01T00:00:00.000Z"),
      endsAt: new Date("2026-12-31T23:59:59.999Z"),
      budgetCents: 123450,
      notes: null,
    });
    const minimal = parseCampaignForm(form({ name: "X", channel: "other", status: "draft", discountCodeId: "", startsAt: "", endsAt: "", budget: "", notes: "" }));
    expect(minimal).toMatchObject({ discountCodeId: null, startsAt: null, endsAt: null, budgetCents: null });
  });

  it("meldet Feldfehler als Codes", () => {
    expect(fieldErrors(() => parseCampaignForm(form({ name: "", channel: "email", status: "draft", budget: "abc", startsAt: "2026-12-10", endsAt: "2026-12-01" })))).toMatchObject({
      name: "required",
      budget: "amount_invalid",
    });
    expect(fieldErrors(() => parseCampaignForm(form({ name: "A", channel: "email", status: "draft", budget: "-5", startsAt: "", endsAt: "" })))).toMatchObject({ budget: "amount_invalid" });
    expect(fieldErrors(() => parseCampaignForm(form({ name: "A", channel: "email", status: "draft", budget: "", startsAt: "2026-12-10", endsAt: "2026-12-01" })))).toMatchObject({
      endsAt: "end_before_start",
    });
    expect(Object.keys(fieldErrors(() => parseCampaignForm(form({ name: "A", channel: "fax", status: "draft" }))))).toContain("channel");
  });

  it("Eingabewerte fuer bestehende Kampagnen", () => {
    expect(dateInputValue(new Date("2026-03-01T00:00:00Z"))).toBe("2026-03-01");
    expect(dateInputValue(null)).toBe("");
    expect(moneyInputValue(123405)).toBe("1234,05");
    expect(moneyInputValue(null)).toBe("");
  });
});

describe("Weitere Formulare", () => {
  it("Warenkorb-Erinnerungen: Grenzen der Wartezeit", () => {
    expect(parseAbandonedCartForm(form({ enabled: "on", delayMinutes: "180" }))).toEqual({ abandonedCartEnabled: true, abandonedCartDelayMinutes: 180 });
    expect(parseAbandonedCartForm(form({ delayMinutes: "30" }))).toEqual({ abandonedCartEnabled: false, abandonedCartDelayMinutes: 30 });
    expect(() => parseAbandonedCartForm(form({ delayMinutes: "10" }))).toThrow(ZodError);
    expect(() => parseAbandonedCartForm(form({ delayMinutes: "20000" }))).toThrow(ZodError);
  });

  it("Benachrichtigungen: Chat-ID und Adresse", () => {
    expect(parseNotificationForm(form({ telegramEnabled: "on", telegramChatId: "-1001234567890", emailAdmin: "Ops@Example.com" }))).toEqual({
      telegramEnabled: true,
      telegramChatId: "-1001234567890",
      emailAdmin: "ops@example.com",
    });
    expect(parseNotificationForm(form({ telegramChatId: "@nexora_shop", emailAdmin: "" })).telegramChatId).toBe("@nexora_shop");
    expect(fieldErrors(() => parseNotificationForm(form({ telegramChatId: "abc def", emailAdmin: "kein-mail" })))).toEqual({
      telegramChatId: "chat_id_invalid",
      emailAdmin: "email_invalid",
    });
  });

  it("Vorlagen erzeugen und bearbeiten", () => {
    expect(parseGenerateForm(form({ productId: UUID, locale: "de", platforms: ["instagram", "tiktok"], campaignId: "" }))).toEqual({
      productId: UUID,
      locale: "de",
      platforms: ["instagram", "tiktok"],
      campaignId: null,
    });
    expect(fieldErrors(() => parseGenerateForm(form({ productId: UUID, locale: "de", campaignId: "" })))).toEqual({ platforms: "platform_required" });
    expect(parseDraftForm(form({ id: UUID, title: "", body: " Text " }))).toEqual({ id: UUID, title: null, body: "Text" });
    expect(fieldErrors(() => parseDraftForm(form({ id: UUID, title: "", body: "" })))).toEqual({ body: "required" });
  });
});

describe("Verwaltungstexte", () => {
  it("enthalten jeden im Formular verwendeten Feldfehler-Code in beiden Sprachen", () => {
    for (const locale of ["de", "it"]) {
      const messages = JSON.parse(readFileSync(path.join(process.cwd(), "messages", "admin", locale, "marketing.json"), "utf8")) as { fieldErrors: Record<string, string> };
      for (const code of ["required", "date_invalid", "amount_invalid", "end_before_start", "chat_id_invalid", "email_invalid", "platform_required"]) {
        expect(messages.fieldErrors[code], `${locale}:${code}`).toBeTruthy();
      }
    }
  });
});
