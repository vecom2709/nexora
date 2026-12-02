import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

const mocks = vi.hoisted(() => ({ sendEmail: vi.fn() }));
vi.mock("@/server/email", () => ({ sendEmail: mocks.sendEmail }));
// Erweiterungsmodule nicht laden: der Test prueft das Verhalten der Registry fuer Jobtypen ohne Handler.
vi.mock("./extensions", () => ({ loadJobExtensions: async () => ({ loaded: [], failed: [] }), listJobExtensionModules: () => [] }));

import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { jobs } from "@/db/schema";
import { DomainError } from "@/server/contracts";
import { enqueueJob, runDueJobs } from "./index";
import { CORE_JOB_TYPES, EXTENSION_JOB_MODULES, JOB_TYPES, payloadSchemas } from "./payloads";
import {
  getJobHandler,
  listMissingJobHandlers,
  listRecurringTasks,
  listRegisteredJobTypes,
  registerJobHandler,
  registerRecurringTask,
  resetJobRegistryForTesting,
} from "./registry";

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  resetJobRegistryForTesting();
  mocks.sendEmail.mockReset();
  await db.delete(jobs);
});

describe("Jobtypen NEXORA", () => {
  it("jeder Jobtyp ist entweder eingebaut oder einem Erweiterungsmodul zugeordnet", () => {
    const extension = Object.keys(EXTENSION_JOB_MODULES);
    expect([...CORE_JOB_TYPES, ...extension].sort()).toEqual([...JOB_TYPES].sort());
    expect(extension.sort()).toEqual(
      [
        "pricing.reprice",
        "finder.rescore",
        "compliance.recheck",
        "stripe.sync_balance",
        "stripe.sync_payouts",
        "stripe.sync_disputes",
        "marketing.abandoned_cart",
        "notify.telegram",
        "backup.run",
        "control.daily_check",
      ].sort(),
    );
  });

  it("prueft die Nutzdaten der neuen Jobtypen", async () => {
    expect(payloadSchemas["notify.telegram"].safeParse({ kind: "order_paid", text: "Neue Bestellung" }).success).toBe(true);
    expect(payloadSchemas["notify.telegram"].safeParse({ kind: "", text: "x" }).success).toBe(false);
    expect(payloadSchemas["backup.run"].safeParse({ kind: "database" }).success).toBe(true);
    expect(payloadSchemas["backup.run"].safeParse({ kind: "cloud" }).success).toBe(false);
    expect(payloadSchemas["stripe.sync_payouts"].safeParse({ since: "2026-12-01T00:00:00Z" }).success).toBe(true);
    expect(payloadSchemas["control.daily_check"].safeParse({ date: "2026-12-02" }).success).toBe(true);
    expect(payloadSchemas["pricing.reprice"].safeParse({ productIds: ["keine-uuid"] }).success).toBe(false);
    const err = await enqueueJob("backup.run", { kind: "cloud" } as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe("job_payload_invalid");
  });
});

describe("Registry", () => {
  it("registriert Handler nur fuer Erweiterungs-Jobtypen", () => {
    expect(() => registerJobHandler("email.send" as never, async () => undefined)).toThrow();
    expect(() => registerJobHandler("gibt.es_nicht" as never, async () => undefined)).toThrow();
    const handler = vi.fn(async () => undefined);
    registerJobHandler("finder.rescore", handler);
    expect(getJobHandler("finder.rescore")).toBe(handler);
    expect(listRegisteredJobTypes()).toEqual(["finder.rescore"]);
    expect(listMissingJobHandlers().map((m) => m.type)).not.toContain("finder.rescore");
    expect(listMissingJobHandlers()).toContainEqual({ type: "backup.run", module: "@/server/ops" });
  });

  it("ein Job ohne registrierten Handler schlaegt sofort mit klarer Meldung fehl (dead, nicht still)", async () => {
    await enqueueJob("control.daily_check", { date: "2026-12-02" });
    await runDueJobs({ limit: 1 });
    const row = (await db.select().from(jobs).where(eq(jobs.type, "control.daily_check")))[0];
    expect(row?.status).toBe("dead");
    expect(row?.lastError).toContain("job_handler_missing");
    expect(row?.lastError).toContain("@/server/control");
    // Der Betreiber wird ueber den ueblichen admin_alert informiert.
    const alerts = (await db.select().from(jobs).where(eq(jobs.type, "email.send"))).map((j) => (j.payload as { template: string }).template);
    expect(alerts).toContain("admin_alert");
  });

  it("ein registrierter Handler bekommt die geprueften Nutzdaten", async () => {
    const handler = vi.fn(async (_payload: unknown) => undefined);
    registerJobHandler("notify.telegram", handler);
    await enqueueJob("notify.telegram", { kind: "order_paid", text: "Bestellung bezahlt" });
    await runDueJobs({ limit: 1 });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]?.[0]).toEqual({ kind: "order_paid", text: "Bestellung bezahlt" });
    const row = (await db.select().from(jobs).where(eq(jobs.type, "notify.telegram")))[0];
    expect(row?.status).toBe("done");
  });

  it("verwaltet wiederkehrende Aufgaben unter eindeutigen Namen", () => {
    const task = vi.fn(async () => undefined);
    registerRecurringTask("control.daily_check", task);
    registerRecurringTask("control.daily_check", task);
    expect(listRecurringTasks().map((t) => t.name)).toEqual(["control.daily_check"]);
    expect(() => registerRecurringTask("Ungueltig Name", task)).toThrow();
  });
});
