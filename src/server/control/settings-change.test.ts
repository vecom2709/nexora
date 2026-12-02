import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { asc } from "drizzle-orm";
import { controlEvents, users } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { shopSettingsSchema } from "@/server/settings";
import { recordControlSettingsChange } from "./admin";

let db: Awaited<ReturnType<typeof createTestDb>>;
let actorId: string;

beforeEach(async () => {
  db = await createTestDb();
  const [user] = await db.insert(users).values({ email: "owner@example.com", role: "owner" }).returning();
  actorId = user!.id;
});
afterAll(async () => {
  await closeDb();
});

const defaults = () => shopSettingsSchema.parse({}).control;

describe("recordControlSettingsChange (Einstellungsreiter Control)", () => {
  it("schreibt fuer jede tatsaechliche Aenderung ein Ereignis mit Quelle und Akteur", async () => {
    const before = defaults();
    const after = {
      ...before,
      mode: "autopilot" as const,
      killSwitches: { ...before.killSwitches, sales: true },
      limits: { ...before.limits, dailySpendCents: 50_000 },
    };
    expect(await recordControlSettingsChange(before, after, actorId)).toBe(3);

    const events = await db.select().from(controlEvents).orderBy(asc(controlEvents.createdAt), asc(controlEvents.kind));
    expect(events.map((e) => e.kind).sort()).toEqual(["killswitch.enabled", "limits.changed", "mode.changed"]);
    for (const event of events) {
      expect(event.actorId).toBe(actorId);
      expect((event.data as { source?: string }).source).toBe("settings");
    }
    expect(events.find((e) => e.kind === "mode.changed")).toMatchObject({ severity: "warning", data: expect.objectContaining({ from: "manual", to: "autopilot" }) });
    expect(events.find((e) => e.kind === "killswitch.enabled")).toMatchObject({ severity: "critical", data: expect.objectContaining({ area: "sales", active: true }) });
  });

  it("ohne Aenderung kein Eintrag; Not-Aus aus = killswitch.disabled", async () => {
    const before = defaults();
    expect(await recordControlSettingsChange(before, defaults(), actorId)).toBe(0);
    expect(await db.select().from(controlEvents)).toHaveLength(0);

    const on = { ...before, killSwitches: { ...before.killSwitches, purchaseOrders: true } };
    expect(await recordControlSettingsChange(on, before, actorId, "settings.killswitches")).toBe(1);
    const [event] = await db.select().from(controlEvents);
    expect(event).toMatchObject({ kind: "killswitch.disabled", data: expect.objectContaining({ area: "purchaseOrders", source: "settings.killswitches" }) });
  });

  it("lehnt ungueltige Akteure ab", async () => {
    await expect(recordControlSettingsChange(defaults(), defaults(), "kein-uuid")).rejects.toBeTruthy();
  });
});
