import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getAssistantOrder, orderFields, setAssistantOrder } from "./order-context";

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
const TOKEN = "a".repeat(43);

afterEach(() => setAssistantOrder(null));

describe("Bestellbezug des Chat-Assistenten", () => {
  it("liefert Bestellnummer und Token fuer den Request-Body, ohne Bestellbezug nichts", () => {
    expect(orderFields(null)).toEqual({});
    expect(orderFields({ orderNumber: "O-2026-000123", orderAccessToken: null })).toEqual({ orderNumber: "O-2026-000123" });
    expect(orderFields({ orderNumber: "O-2026-000123", orderAccessToken: TOKEN })).toEqual({ orderNumber: "O-2026-000123", orderAccessToken: TOKEN });
    setAssistantOrder({ orderNumber: "O-2026-000123", orderAccessToken: TOKEN });
    expect(getAssistantOrder()?.orderAccessToken).toBe(TOKEN);
    setAssistantOrder(null);
    expect(getAssistantOrder()).toBeNull();
  });

  it("das Widget sendet den Bezug nur im JSON-Body und hat kein Formular fuer Bestellnummer + E-Mail mehr", () => {
    const widget = read("src/components/shop/assistant/chat-widget.tsx");
    expect(widget).toMatch(/JSON\.stringify\(\{ action: "ask", question: trimmed, locale, \.\.\.orderFields\(order\) \}\)/);
    expect(widget).toContain('const ENDPOINT = "/api/assistant";');
    expect(widget).not.toMatch(/fetch\(`/);
    expect(widget).not.toMatch(/needsVerification|verifyTitle|verifySubmit|setVerify/);
    expect(widget).not.toMatch(/console\./);
    // Die Eskalation erhaelt nur die Bestellnummer, nie den Token.
    const escalateBody = /JSON\.stringify\(\{ action: "escalate"[^)]*\}\)/.exec(widget)?.[0] ?? "";
    expect(escalateBody).toContain("orderNumber: order?.orderNumber");
    expect(escalateBody).not.toContain("orderAccessToken");
  });

  it("die Bestellseite meldet nur den fuer diese Bestellung gueltigen Token", () => {
    const page = read("src/app/[locale]/order/[number]/page.tsx");
    expect(page).toContain("<AssistantOrderContext orderNumber={order.number} orderAccessToken={validToken} />");
    const route = read("src/app/api/assistant/route.ts");
    expect(route).toMatch(/orderAccessToken: z\.string\(\)/);
  });
});
