import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { auditLog, marketingConsents } from "@/db/schema";
import { confirmConsent, recordConsent, signUnsubscribeToken } from "@/server/marketing";
import { POST } from "./route";

let db: Db;

beforeAll(async () => {
  delete process.env.SMTP_HOST;
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
});

function post(token: string | null, body = "List-Unsubscribe=One-Click") {
  const url = `https://shop.example/it/unsubscribe/one-click${token === null ? "" : `?token=${encodeURIComponent(token)}`}`;
  return POST(new Request(url, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } }));
}

describe("POST /[locale]/unsubscribe/one-click (RFC 8058)", () => {
  it("widerruft die Einwilligung mit signiertem Token und protokolliert es", async () => {
    const { consentId, token } = await recordConsent({ email: "oneclick@example.com", source: "footer", locale: "it" });
    await confirmConsent(token);
    const response = await post(signUnsubscribeToken(consentId));
    expect(response.status).toBe(200);
    const [row] = await db.select().from(marketingConsents).where(eq(marketingConsents.id, consentId));
    expect(row?.withdrawnAt).toBeInstanceOf(Date);
    const audits = await db.select().from(auditLog).where(eq(auditLog.action, "marketing.consent.withdrawn"));
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0]?.data)).not.toContain("oneclick@example.com");
  });

  it("lehnt fehlende, gefaelschte Tokens und fehlenden One-Click-Rumpf ab", async () => {
    expect((await post(null)).status).toBe(400);
    expect((await post("00000000-0000-4000-8000-000000000000.falsch")).status).toBe(404);
    const { consentId } = await recordConsent({ email: "x@example.com", source: "footer", locale: "it" });
    expect((await post(signUnsubscribeToken(consentId), "")).status).toBe(400);
  });
});
