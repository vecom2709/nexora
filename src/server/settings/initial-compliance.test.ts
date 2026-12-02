import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { jobs, products } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";

const control = vi.hoisted(() => ({ fail: false }));
vi.mock("@/server/compliance", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/compliance")>();
  return {
    ...original,
    recheckAll: async (opts?: { productIds?: string[] }) => {
      if (control.fail) throw new Error("Pruefung nicht moeglich");
      return original.recheckAll(opts);
    },
  };
});

import { runInitialComplianceCheck } from "./status";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  control.fail = false;
});
afterAll(async () => {
  await closeDb();
});

describe("erste Compliance-Pruefung (Setup)", () => {
  it("prueft nur nie gepruefte, nicht archivierte Produkte; zweiter Aufruf findet nichts mehr", async () => {
    const checkedAt = new Date("2026-01-01T00:00:00Z");
    const [fresh] = await db.insert(products).values({ slug: "neu", status: "active" }).returning({ id: products.id });
    const [done] = await db
      .insert(products)
      .values({ slug: "geprueft", status: "active", complianceStatus: "ok", complianceCheckedAt: checkedAt })
      .returning({ id: products.id });
    await db.insert(products).values({ slug: "archiv", status: "archived" });

    const first = await runInitialComplianceCheck();
    expect(first).toMatchObject({ mode: "checked", checked: 1 });

    const [freshRow] = await db.select().from(products).where(eq(products.id, fresh!.id));
    expect(freshRow!.complianceCheckedAt).toBeInstanceOf(Date);
    // Das bereits gepruefte Produkt bleibt unberuehrt.
    const [doneRow] = await db.select().from(products).where(eq(products.id, done!.id));
    expect(doneRow!.complianceCheckedAt?.toISOString()).toBe(checkedAt.toISOString());
    expect(doneRow!.complianceStatus).toBe("ok");

    expect(await runInitialComplianceCheck()).toEqual({ mode: "none" });
  });

  it("ohne ungepruefte Produkte passiert nichts", async () => {
    expect(await runInitialComplianceCheck()).toEqual({ mode: "none" });
    expect(await db.select().from(jobs)).toHaveLength(0);
  });

  it("scheitert die Pruefung, wird compliance.recheck fuer dieselben Produkte eingereiht", async () => {
    const [fresh] = await db.insert(products).values({ slug: "neu-2", status: "draft" }).returning({ id: products.id });
    control.fail = true;

    const result = await runInitialComplianceCheck();
    expect(result).toMatchObject({ mode: "queued", pending: 1, error: "Pruefung nicht moeglich" });
    const queued = await db.select().from(jobs).where(eq(jobs.type, "compliance.recheck"));
    expect(queued).toHaveLength(1);
    expect(queued[0]!.payload).toEqual({ productIds: [fresh!.id] });
  });
});
