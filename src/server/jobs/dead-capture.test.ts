import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { errorEvents, jobs } from "@/db/schema";

const mocks = vi.hoisted(() => ({ sendEmail: vi.fn(), issueDocumentForOrder: vi.fn() }));
vi.mock("@/server/email", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("@/server/accounting", () => ({ issueDocumentForOrder: mocks.issueDocumentForOrder, issueCreditNoteForRefund: vi.fn() }));

import { loadJobExtensions as loadFromIndex, runDueJobs } from "./index";
import { loadJobExtensions } from "./extensions";

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await closeDb();
});
beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  await db.delete(jobs);
  await db.delete(errorEvents);
  mocks.sendEmail.mockReset();
  mocks.issueDocumentForOrder.mockReset();
});

describe("endgueltig gescheiterte Jobs im Fehlerprotokoll", () => {
  it("dead -> error_events mit Quelle job:<typ>, Job-ID und Versuch", async () => {
    mocks.issueDocumentForOrder.mockRejectedValue(new Error("Rechnungsdienst nicht erreichbar"));
    const [job] = await db
      .insert(jobs)
      .values({ type: "invoice.issue", payload: { orderId: crypto.randomUUID() }, maxAttempts: 1 })
      .returning({ id: jobs.id });

    await runDueJobs({ workerId: "w-test" });

    expect((await db.select().from(jobs).where(eq(jobs.id, job!.id)))[0]!.status).toBe("dead");
    const events = await db.select().from(errorEvents);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ source: "job:invoice.issue", level: "error" });
    expect(events[0]!.message).toContain("Rechnungsdienst nicht erreichbar");
    expect(events[0]!.context).toMatchObject({ jobId: job!.id, attempt: 1 });
  });

  it("ein Fehlversuch mit verbleibenden Versuchen landet nicht im Fehlerprotokoll", async () => {
    mocks.issueDocumentForOrder.mockRejectedValue(new Error("voruebergehend"));
    await db.insert(jobs).values({ type: "invoice.issue", payload: { orderId: crypto.randomUUID() }, maxAttempts: 3 });
    await runDueJobs({ workerId: "w-test" });
    expect(await db.select().from(errorEvents)).toHaveLength(0);
  });

  it("loadJobExtensions ist ueber @/server/jobs erreichbar", () => {
    expect(loadFromIndex).toBe(loadJobExtensions);
  });
});
