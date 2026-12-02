import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { authTokens, carts, jobs, orders, rateLimits, sessions, settings, stripeEvents, users } from "@/db/schema";
import { DomainError } from "@/server/contracts";

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  issueDocumentForOrder: vi.fn(),
  issueCreditNoteForRefund: vi.fn(),
  createPurchaseOrdersForOrder: vi.fn(),
  sendPurchaseOrder: vi.fn(),
  syncSupplierFeed: vi.fn(),
  enqueueDueFeedSyncs: vi.fn(),
  enqueueDueTrackingPolls: vi.fn(),
  pollPurchaseOrderTracking: vi.fn(),
  syncPaymentFee: vi.fn(),
  cancelUnpaidOrder: vi.fn(),
  getOrderById: vi.fn(),
}));

vi.mock("@/server/email", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("@/server/accounting", () => ({
  issueDocumentForOrder: mocks.issueDocumentForOrder,
  issueCreditNoteForRefund: mocks.issueCreditNoteForRefund,
}));
vi.mock("@/server/suppliers", () => ({
  createPurchaseOrdersForOrder: mocks.createPurchaseOrdersForOrder,
  sendPurchaseOrder: mocks.sendPurchaseOrder,
  syncSupplierFeed: mocks.syncSupplierFeed,
  enqueueDueFeedSyncs: mocks.enqueueDueFeedSyncs,
  enqueueDueTrackingPolls: mocks.enqueueDueTrackingPolls,
  pollPurchaseOrderTracking: mocks.pollPurchaseOrderTracking,
}));
vi.mock("@/server/payments", () => ({ syncPaymentFee: mocks.syncPaymentFee }));
vi.mock("@/server/orders", () => ({ cancelUnpaidOrder: mocks.cancelUnpaidOrder, getOrderById: mocks.getOrderById }));

import {
  BACKOFF_MAX_MS,
  computeBackoffMs,
  enqueueJob,
  getJobStats,
  listJobs,
  retryJob,
  runDueJobs,
  scheduleRecurring,
  setHeartbeatIntervalForTesting,
} from "./index";
import { runCleanup } from "./maintenance";

let db: Db;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const alertMessage = { to: "kunde@example.com", template: "password_reset" as const, locale: "de" as const, data: { url: "https://shop.example/reset" } };

async function allJobs() {
  return db.select().from(jobs).orderBy(jobs.createdAt);
}

async function insertOrder(overrides: Partial<typeof orders.$inferInsert> = {}): Promise<string> {
  const address = { name: "Anna Rossi", line1: "Via Roma 1", postalCode: "20100", city: "Milano", country: "IT" };
  const [row] = await db
    .insert(orders)
    .values({
      number: `O-2026-${randomUUID().slice(0, 6)}`,
      email: "anna@example.com",
      billingAddress: address,
      shippingAddress: address,
      itemsNetCents: 1000,
      totalCents: 1000,
      taxCountry: "IT",
      taxRegime: "forfettario",
      taxTreatment: "forfettario_no_vat",
      accessTokenHash: "hash",
      termsAcceptedAt: new Date(),
      ...overrides,
    })
    .returning({ id: orders.id });
  return row!.id;
}

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.sendEmail.mockResolvedValue(undefined);
  mocks.enqueueDueFeedSyncs.mockResolvedValue(0);
  await db.delete(jobs);
  await db.delete(orders);
  await db.delete(settings);
});

describe("enqueueJob", () => {
  it("reiht Jobs ein und verhindert Duplikate ueber dedupeKey", async () => {
    await enqueueJob("email.send", alertMessage, { dedupeKey: "mail:1" });
    await enqueueJob("email.send", alertMessage, { dedupeKey: "mail:1" });
    await enqueueJob("email.send", alertMessage);
    await enqueueJob("email.send", alertMessage);

    const rows = await allJobs();
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r.dedupeKey === "mail:1")).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "email.send", status: "pending", attempts: 0, maxAttempts: 8, payload: alertMessage });
  });

  it("uebernimmt runAt und maxAttempts", async () => {
    const runAt = new Date(Date.now() + 60 * MINUTE);
    await enqueueJob("payments.sync_fee", { paymentId: randomUUID() }, { runAt, maxAttempts: 3 });
    const [row] = await allJobs();
    expect(row!.runAt.getTime()).toBe(runAt.getTime());
    expect(row!.maxAttempts).toBe(3);
  });

  it("lehnt ungueltige Nutzdaten und unbekannte Typen ab", async () => {
    await expect(enqueueJob("invoice.issue", { orderId: "keine-uuid" })).rejects.toMatchObject({ code: "job_payload_invalid" });
    await expect(enqueueJob("gibt.es.nicht" as never, {} as never)).rejects.toMatchObject({ code: "job_type_unknown" });
    await expect(enqueueJob("maintenance.cleanup", { x: 1 } as never)).rejects.toBeInstanceOf(DomainError);
    expect(await allJobs()).toHaveLength(0);
  });

  it("nimmt an der Transaktion teil: Rollback verwirft den Job, Commit behaelt ihn", async () => {
    await expect(
      db.transaction(async (tx) => {
        await enqueueJob("invoice.issue", { orderId: randomUUID() }, { tx });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await allJobs()).toHaveLength(0);

    await db.transaction(async (tx) => {
      await enqueueJob("invoice.issue", { orderId: randomUUID() }, { tx });
    });
    expect(await allJobs()).toHaveLength(1);
  });
});

describe("runDueJobs", () => {
  it("verarbeitet nur faellige Jobs und markiert sie als erledigt", async () => {
    await enqueueJob("email.send", alertMessage);
    await enqueueJob("email.send", alertMessage, { runAt: new Date(Date.now() + 60 * MINUTE), dedupeKey: "spaeter" });

    expect(await runDueJobs({ workerId: "t" })).toBe(1);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).toHaveBeenCalledWith(alertMessage);

    const rows = await allJobs();
    const done = rows.find((r) => r.dedupeKey === null)!;
    expect(done).toMatchObject({ status: "done", lockedAt: null, lockedBy: null, lastError: null });
    expect(done.finishedAt).toBeInstanceOf(Date);
    expect(rows.find((r) => r.dedupeKey === "spaeter")!.status).toBe("pending");
  });

  it("beachtet das Limit", async () => {
    for (let i = 0; i < 4; i++) await enqueueJob("email.send", alertMessage);
    expect(await runDueJobs({ limit: 3 })).toBe(3);
    expect(await runDueJobs({ limit: 3 })).toBe(1);
    expect(await runDueJobs({ limit: 3 })).toBe(0);
  });

  it("plant nach einem Fehler mit Backoff neu ein und kuerzt den Fehlertext", async () => {
    mocks.sendEmail.mockRejectedValueOnce(new Error("Verbindung abgelehnt. ".repeat(300)));
    await enqueueJob("email.send", alertMessage);

    const before = Date.now();
    expect(await runDueJobs()).toBe(1);
    const [row] = await allJobs();
    expect(row).toMatchObject({ status: "pending", attempts: 1, lockedAt: null, lockedBy: null });
    expect(row!.lastError).toHaveLength(2000);
    // Erster Fehlversuch: 30 s abzueglich hoechstens 20 % Jitter.
    const delay = row!.runAt.getTime() - before;
    expect(delay).toBeGreaterThanOrEqual(24_000);
    expect(delay).toBeLessThanOrEqual(30_000 + 5_000);

    // Noch nicht faellig -> wird nicht erneut ausgefuehrt.
    expect(await runDueJobs()).toBe(0);

    // Faellig gestellt und diesmal erfolgreich.
    await db.update(jobs).set({ runAt: new Date(Date.now() - 1000) });
    expect(await runDueJobs()).toBe(1);
    expect((await allJobs())[0]).toMatchObject({ status: "done", attempts: 1, lastError: null });
  });

  it("setzt den Job nach maxAttempts auf dead und alarmiert genau einmal", async () => {
    await db.insert(settings).values({ key: "shop", value: { shop: { supportEmail: "betrieb@example.com", defaultLocale: "de" } } });
    mocks.syncPaymentFee.mockRejectedValue(new DomainError("stripe_unavailable", "Stripe nicht erreichbar"));
    const paymentId = randomUUID();
    await enqueueJob("payments.sync_fee", { paymentId }, { maxAttempts: 2 });

    await runDueJobs();
    await db.update(jobs).set({ runAt: new Date(Date.now() - 1000) }).where(eq(jobs.type, "payments.sync_fee"));
    await runDueJobs({ limit: 1 });

    const rows = await allJobs();
    const dead = rows.find((r) => r.type === "payments.sync_fee")!;
    expect(dead).toMatchObject({ status: "dead", attempts: 2, lastError: "stripe_unavailable: Stripe nicht erreichbar" });
    expect(dead.finishedAt).toBeInstanceOf(Date);

    const alerts = rows.filter((r) => r.type === "email.send");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.dedupeKey).toMatch(new RegExp(`^job-dead:${dead.id}:\\d{4}-\\d{2}-\\d{2}$`));
    expect(alerts[0]!.payload).toMatchObject({
      to: "betrieb@example.com",
      template: "admin_alert",
      locale: "de",
      entity: "job",
      entityId: dead.id,
      data: { subject: expect.stringContaining("payments.sync_fee"), message: expect.stringContaining("Stripe nicht erreichbar") },
    });

    // Der Alarm wird als normaler Job zugestellt; tote Jobs werden nicht erneut ausgefuehrt.
    expect(await runDueJobs()).toBe(1);
    expect(mocks.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ template: "admin_alert" }));
    expect(mocks.syncPaymentFee).toHaveBeenCalledTimes(2);
  });

  it("erzeugt keine Alarmschleife, wenn der Alarm selbst nicht zustellbar ist", async () => {
    mocks.sendEmail.mockRejectedValue(new Error("SMTP down"));
    await enqueueJob(
      "email.send",
      { to: "betrieb@example.com", template: "admin_alert", locale: "de", data: { subject: "s", message: "m" } },
      { maxAttempts: 1 },
    );
    await runDueJobs();
    const rows = await allJobs();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("dead");
  });

  it("behandelt period_locked als dauerhaften Fehler: sofort dead mit Hinweis und Alarm, keine Wiederholung", async () => {
    await db.insert(settings).values({ key: "shop", value: { shop: { supportEmail: "betrieb@example.com", defaultLocale: "de" } } });
    mocks.issueDocumentForOrder.mockRejectedValue(new DomainError("period_locked", "Die Buchungsperiode 2026-10 ist gesperrt", { period: "2026-10" }));
    const orderId = randomUUID();
    await enqueueJob("invoice.issue", { orderId }, { maxAttempts: 8 });

    expect(await runDueJobs({ limit: 1 })).toBe(1);
    const rows = await allJobs();
    const dead = rows.find((r) => r.type === "invoice.issue")!;
    expect(dead).toMatchObject({ status: "dead", attempts: 1 });
    expect(dead.lastError).toContain("Buchungsperiode ist gesperrt");
    expect(dead.lastError).toContain("period_locked: Die Buchungsperiode 2026-10 ist gesperrt");
    const alerts = rows.filter((r) => r.type === "email.send");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.payload).toMatchObject({ template: "admin_alert", data: { message: expect.stringContaining("Periode unter Buchhaltung pruefen") } });

    // Andere DomainErrors werden weiterhin wiederholt.
    mocks.issueDocumentForOrder.mockRejectedValue(new DomainError("conflict", "voruebergehend"));
    await db.delete(jobs).where(eq(jobs.type, "email.send"));
    await enqueueJob("invoice.issue", { orderId: randomUUID() }, { maxAttempts: 8 });
    await runDueJobs({ limit: 1 });
    const retried = (await allJobs()).find((r) => r.type === "invoice.issue" && r.status !== "dead")!;
    expect(retried).toMatchObject({ status: "pending", attempts: 1 });
    expect(mocks.issueDocumentForOrder).toHaveBeenCalledTimes(2);
  });

  it("setzt Jobs mit unbekanntem Typ oder kaputten Nutzdaten sofort auf dead", async () => {
    await db.insert(jobs).values([
      { type: "gibt.es.nicht", payload: {} },
      { type: "invoice.issue", payload: { orderId: 42 } },
    ]);
    // Limit 2: die dabei entstehenden Alarm-Mails bleiben fuer den naechsten Durchgang liegen.
    expect(await runDueJobs({ limit: 2 })).toBe(2);
    const rows = (await allJobs()).filter((r) => r.type !== "email.send");
    expect(rows.map((r) => r.status)).toEqual(["dead", "dead"]);
    expect(rows.map((r) => r.attempts)).toEqual([1, 1]);
    expect(mocks.issueDocumentForOrder).not.toHaveBeenCalled();
  });

  it("sperrt laufende Jobs: ein zweiter Worker fuehrt denselben Job nicht aus", async () => {
    let release!: () => void;
    const started = new Promise<void>((resolveStarted) => {
      mocks.sendEmail.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
            resolveStarted();
          }),
      );
    });
    await enqueueJob("email.send", alertMessage);

    const first = runDueJobs({ workerId: "a" });
    await started;
    expect((await allJobs())[0]).toMatchObject({ status: "running", lockedBy: "a" });
    expect(await runDueJobs({ workerId: "b" })).toBe(0);
    release();
    expect(await first).toBe(1);

    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect((await allJobs())[0]!.status).toBe("done");
  });

  it("gibt haengende Jobs nach 15 Minuten wieder frei und zaehlt den Abbruch als Versuch", async () => {
    await db.insert(jobs).values([
      { type: "email.send", payload: alertMessage, status: "running", lockedAt: new Date(Date.now() - 20 * MINUTE), lockedBy: "tot", dedupeKey: "alt" },
      { type: "email.send", payload: alertMessage, status: "running", lockedAt: new Date(Date.now() - 5 * MINUTE), lockedBy: "lebt", dedupeKey: "frisch" },
    ]);
    expect(await runDueJobs()).toBe(1);
    const rows = await allJobs();
    expect(rows.find((r) => r.dedupeKey === "alt")).toMatchObject({ status: "done", attempts: 1 });
    expect(rows.find((r) => r.dedupeKey === "frisch")).toMatchObject({ status: "running", lockedBy: "lebt", attempts: 0 });
  });

  it("erneuert die Sperre lang laufender Jobs per Heartbeat, sodass kein zweiter Worker sie uebernimmt", async () => {
    setHeartbeatIntervalForTesting(20);
    try {
      await enqueueJob("supplier.sync_feed", { supplierId: randomUUID() });
      const jobId = (await allJobs())[0]!.id;
      const lockedAtOf = async () => (await db.select({ lockedAt: jobs.lockedAt }).from(jobs).where(eq(jobs.id, jobId)))[0]!.lockedAt!;

      let release!: () => void;
      let secondWorker = 0;
      const stale = new Date(Date.now() - 20 * MINUTE);
      mocks.syncSupplierFeed.mockImplementationOnce(async () => {
        // Die Sperre ist (scheinbar) alt: ohne Heartbeat wuerde ein zweiter Worker den Job jetzt freigeben und erneut starten.
        await db.update(jobs).set({ lockedAt: stale }).where(eq(jobs.id, jobId));
        for (let i = 0; i < 200 && (await lockedAtOf()).getTime() <= stale.getTime(); i++) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect((await lockedAtOf()).getTime()).toBeGreaterThan(stale.getTime());
        secondWorker = await runDueJobs({ workerId: "b" });
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      });

      const first = runDueJobs({ workerId: "a" });
      // Warten, bis der Handler laeuft und der zweite Worker geprueft hat.
      for (let i = 0; i < 500 && release === undefined; i++) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(secondWorker).toBe(0);
      expect((await allJobs())[0]).toMatchObject({ status: "running", lockedBy: "a", attempts: 0 });
      release();
      expect(await first).toBe(1);

      expect(mocks.syncSupplierFeed).toHaveBeenCalledTimes(1);
      expect((await allJobs())[0]).toMatchObject({ status: "done", attempts: 0, lockedAt: null, lockedBy: null, lastError: null });
    } finally {
      setHeartbeatIntervalForTesting(null);
    }
  });

  it("verliert einen erfolgreich beendeten Lauf nicht, wenn die Sperre zwischenzeitlich freigegeben wurde", async () => {
    await enqueueJob("supplier.sync_feed", { supplierId: randomUUID() });
    const jobId = (await allJobs())[0]!.id;
    mocks.syncSupplierFeed.mockImplementationOnce(async () => {
      // Ein anderer Worker hat den Job faelschlich als haengend eingestuft und wieder freigegeben.
      await db
        .update(jobs)
        .set({ status: "pending", attempts: 1, lastError: "Zeitueberschreitung", lockedAt: null, lockedBy: null, runAt: new Date() })
        .where(eq(jobs.id, jobId));
    });

    expect(await runDueJobs({ workerId: "a" })).toBe(1);
    // Der Lauf war erfolgreich: der Job ist erledigt und wird nicht noch einmal ausgefuehrt.
    expect((await allJobs())[0]).toMatchObject({ status: "done", lastError: null, lockedAt: null, lockedBy: null });
    expect(await runDueJobs({ workerId: "b" })).toBe(0);
    expect(mocks.syncSupplierFeed).toHaveBeenCalledTimes(1);
  });

  it("setzt haengende Jobs ohne verbleibende Versuche auf dead", async () => {
    await db.insert(jobs).values({
      type: "supplier.sync_feed",
      payload: { supplierId: randomUUID() },
      status: "running",
      attempts: 2,
      maxAttempts: 3,
      lockedAt: new Date(Date.now() - 16 * MINUTE),
      lockedBy: "tot",
    });
    await runDueJobs({ limit: 1 });
    const rows = await allJobs();
    expect(rows.find((r) => r.type === "supplier.sync_feed")).toMatchObject({ status: "dead", attempts: 3, lockedBy: null });
    expect(mocks.syncSupplierFeed).not.toHaveBeenCalled();
    expect(rows.some((r) => r.type === "email.send" && (r.payload as { template: string }).template === "admin_alert")).toBe(true);
  });
});

describe("computeBackoffMs", () => {
  it("waechst exponentiell ab 30 s, mit hoechstens 20 % Jitter nach unten", () => {
    for (let n = 0; n < 9; n++) {
      const full = 30_000 * 2 ** n;
      for (let i = 0; i < 50; i++) {
        const value = computeBackoffMs(n);
        expect(value).toBeLessThanOrEqual(full);
        expect(value).toBeGreaterThanOrEqual(full * 0.8);
        expect(Number.isInteger(value)).toBe(true);
      }
    }
  });

  it("ist auf 6 Stunden begrenzt", () => {
    for (const n of [10, 11, 20, 1000]) {
      const value = computeBackoffMs(n);
      expect(value).toBeLessThanOrEqual(BACKOFF_MAX_MS);
      expect(value).toBeGreaterThanOrEqual(BACKOFF_MAX_MS * 0.8);
    }
  });

  it("streut tatsaechlich", () => {
    const values = new Set(Array.from({ length: 30 }, () => computeBackoffMs(5)));
    expect(values.size).toBeGreaterThan(1);
  });
});

describe("Handler", () => {
  it("invoice.issue stellt das Dokument aus und reiht bei Rechnungen die Mail ein", async () => {
    const orderId = randomUUID();
    const invoiceId = randomUUID();
    mocks.issueDocumentForOrder.mockResolvedValue({ invoiceId });
    mocks.getOrderById.mockResolvedValue({ id: orderId, email: "anna@example.com", locale: "fr", invoices: [{ id: invoiceId, fullNumber: "FT 2026/000001", type: "invoice" }] });
    await enqueueJob("invoice.issue", { orderId });

    // Zweimal ausfuehren (z. B. Wiederholung): die Mail wird nur einmal eingereiht.
    await runDueJobs({ limit: 1 });
    await db.update(jobs).set({ status: "pending" }).where(eq(jobs.type, "invoice.issue"));
    await runDueJobs({ limit: 1 });

    expect(mocks.issueDocumentForOrder).toHaveBeenCalledWith(orderId);
    const mails = (await allJobs()).filter((r) => r.type === "email.send");
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({
      dedupeKey: `email:invoice_available:${invoiceId}`,
      payload: { to: "anna@example.com", template: "invoice_available", locale: "fr", data: { orderId, invoiceId }, entity: "invoice", entityId: invoiceId },
    });
  });

  it("invoice.issue verschickt fuer Zahlungsbelege keine Mail", async () => {
    const orderId = randomUUID();
    const invoiceId = randomUUID();
    mocks.issueDocumentForOrder.mockResolvedValue({ invoiceId });
    mocks.getOrderById.mockResolvedValue({ id: orderId, email: "a@example.com", locale: "it", invoices: [{ id: invoiceId, fullNumber: "RC 2026/000001", type: "receipt" }] });
    await enqueueJob("invoice.issue", { orderId });
    await runDueJobs();
    expect((await allJobs()).filter((r) => r.type === "email.send")).toHaveLength(0);
  });

  it("leitet jeden Jobtyp an die passende Vertragsfunktion weiter", async () => {
    const ids = { refundId: randomUUID(), orderId: randomUUID(), purchaseOrderId: randomUUID(), supplierId: randomUUID(), paymentId: randomUUID() };
    await enqueueJob("invoice.credit_note", { refundId: ids.refundId });
    await enqueueJob("supplier.create_purchase_orders", { orderId: ids.orderId });
    await enqueueJob("supplier.send_purchase_order", { purchaseOrderId: ids.purchaseOrderId });
    await enqueueJob("supplier.sync_feed", { supplierId: ids.supplierId });
    await enqueueJob("payments.sync_fee", { paymentId: ids.paymentId });
    await enqueueJob("orders.cancel_unpaid", { orderId: ids.orderId });

    expect(await runDueJobs({ limit: 10 })).toBe(6);
    expect(mocks.issueCreditNoteForRefund).toHaveBeenCalledWith(ids.refundId);
    expect(mocks.createPurchaseOrdersForOrder).toHaveBeenCalledWith(ids.orderId);
    expect(mocks.sendPurchaseOrder).toHaveBeenCalledWith(ids.purchaseOrderId);
    expect(mocks.syncSupplierFeed).toHaveBeenCalledWith(ids.supplierId);
    expect(mocks.syncPaymentFee).toHaveBeenCalledWith(ids.paymentId);
    expect(mocks.cancelUnpaidOrder).toHaveBeenCalledWith(ids.orderId, "timeout");
    expect((await allJobs()).every((r) => r.status === "done")).toBe(true);
  });
});

describe("maintenance.cleanup", () => {
  it("loescht nur abgelaufene bzw. alte Daten", async () => {
    const now = new Date();
    const past = (ms: number) => new Date(now.getTime() - ms);
    const future = new Date(now.getTime() + DAY);
    const [user] = await db.insert(users).values({ email: `u-${randomUUID()}@example.com` }).returning({ id: users.id });
    const userId = user!.id;

    await db.insert(sessions).values([
      { tokenHash: "s-alt", userId, expiresAt: past(MINUTE) },
      { tokenHash: "s-neu", userId, expiresAt: future },
    ]);
    await db.insert(authTokens).values([
      { purpose: "password_reset", tokenHash: "t-alt", userId, expiresAt: past(MINUTE) },
      { purpose: "password_reset", tokenHash: "t-neu", userId, expiresAt: future },
    ]);
    await db.insert(rateLimits).values([
      { key: "login:alt", windowStart: past(2 * DAY), count: 3 },
      { key: "login:neu", windowStart: past(MINUTE), count: 3 },
    ]);
    await db.insert(carts).values([
      { tokenHash: "c-alt", updatedAt: past(31 * DAY) },
      { tokenHash: "c-neu", updatedAt: past(29 * DAY) },
    ]);
    await db.insert(stripeEvents).values([
      { id: "evt_alt", type: "x", createdAt: past(91 * DAY) },
      { id: "evt_neu", type: "x", createdAt: past(89 * DAY) },
    ]);
    await db.insert(jobs).values([
      { type: "maintenance.cleanup", status: "done", finishedAt: past(31 * DAY), dedupeKey: "j-alt" },
      { type: "maintenance.cleanup", status: "done", finishedAt: past(29 * DAY), dedupeKey: "j-neu" },
      { type: "maintenance.cleanup", status: "dead", finishedAt: past(60 * DAY), dedupeKey: "j-tot" },
    ]);

    const result = await runCleanup(now);
    expect(result).toEqual({ sessions: 1, authTokens: 1, rateLimits: 1, carts: 1, jobs: 1, stripeEvents: 1 });

    expect((await db.select().from(sessions)).map((r) => r.tokenHash)).toEqual(["s-neu"]);
    expect((await db.select().from(authTokens)).map((r) => r.tokenHash)).toEqual(["t-neu"]);
    expect((await db.select().from(rateLimits)).map((r) => r.key)).toEqual(["login:neu"]);
    expect((await db.select().from(carts)).map((r) => r.tokenHash)).toEqual(["c-neu"]);
    expect((await db.select().from(stripeEvents)).map((r) => r.id)).toEqual(["evt_neu"]);
    expect((await allJobs()).map((r) => r.dedupeKey).sort()).toEqual(["j-neu", "j-tot"]);

    await db.delete(sessions);
    await db.delete(authTokens);
    await db.delete(rateLimits);
    await db.delete(carts);
    await db.delete(stripeEvents);
    await db.delete(users);
  });

  it("laeuft als Job", async () => {
    await enqueueJob("maintenance.cleanup", {});
    expect(await runDueJobs()).toBe(1);
    expect((await allJobs())[0]!.status).toBe("done");
  });
});

describe("scheduleRecurring", () => {
  it("stoesst Feed-Syncs an und reiht das Aufraeumen einmal je Tag ein", async () => {
    await scheduleRecurring();
    await scheduleRecurring();
    expect(mocks.enqueueDueFeedSyncs).toHaveBeenCalledTimes(2);
    const cleanup = (await allJobs()).filter((r) => r.type === "maintenance.cleanup");
    expect(cleanup).toHaveLength(1);
    expect(cleanup[0]!.dedupeKey).toBe(`maintenance.cleanup:${new Date().toISOString().slice(0, 10)}`);
  });

  it("reiht ueberfaellige unbezahlte Bestellungen einmalig zur Stornierung ein", async () => {
    // Standard-Zahlungsfrist: 120 Minuten.
    const overdue = await insertOrder({ createdAt: new Date(Date.now() - 121 * MINUTE) });
    await insertOrder({ createdAt: new Date(Date.now() - 60 * MINUTE) });
    await insertOrder({ createdAt: new Date(Date.now() - 300 * MINUTE), status: "paid" });

    await scheduleRecurring();
    await scheduleRecurring();
    const cancels = (await allJobs()).filter((r) => r.type === "orders.cancel_unpaid");
    expect(cancels).toHaveLength(1);
    expect(cancels[0]!.payload).toEqual({ orderId: overdue });
  });

  it("fuehrt die uebrigen Schritte aus, wenn einer scheitert, und meldet den Fehler", async () => {
    mocks.enqueueDueFeedSyncs.mockRejectedValue(new Error("Feed kaputt"));
    await expect(scheduleRecurring()).rejects.toMatchObject({ code: "schedule_failed", message: expect.stringContaining("Feed kaputt") });
    expect((await allJobs()).filter((r) => r.type === "maintenance.cleanup")).toHaveLength(1);
  });
});

describe("Verwaltung", () => {
  it("listJobs filtert und paginiert", async () => {
    for (let i = 0; i < 5; i++) await enqueueJob("email.send", alertMessage);
    await enqueueJob("maintenance.cleanup", {});
    await db.update(jobs).set({ status: "dead" }).where(eq(jobs.type, "maintenance.cleanup"));

    const page1 = await listJobs({ type: "email.send" }, { page: 1, pageSize: 2 });
    expect(page1).toMatchObject({ total: 5, page: 1, pageSize: 2 });
    expect(page1.items).toHaveLength(2);
    const page3 = await listJobs({ type: "email.send" }, { page: 3, pageSize: 2 });
    expect(page3.items).toHaveLength(1);

    expect((await listJobs({ status: "dead" })).items.map((r) => r.type)).toEqual(["maintenance.cleanup"]);
    expect((await listJobs()).total).toBe(6);
    await expect(listJobs({ status: "kaputt" as never })).rejects.toMatchObject({ code: "job_filter_invalid" });
  });

  it("retryJob stellt tote Jobs wieder ein und lehnt erledigte ab", async () => {
    mocks.sendEmail.mockRejectedValueOnce(new Error("einmal kaputt"));
    await enqueueJob("email.send", { ...alertMessage, template: "order_confirmation", data: { orderId: randomUUID() } }, { maxAttempts: 1 });
    await runDueJobs({ limit: 1 });
    const dead = (await allJobs()).find((r) => r.status === "dead")!;

    await retryJob(dead.id);
    expect((await db.select().from(jobs).where(eq(jobs.id, dead.id)))[0]).toMatchObject({ status: "pending", attempts: 0, finishedAt: null });
    await runDueJobs({ limit: 10 });
    expect((await db.select().from(jobs).where(eq(jobs.id, dead.id)))[0]!.status).toBe("done");

    await expect(retryJob(dead.id)).rejects.toMatchObject({ code: "job_not_retryable" });
    await expect(retryJob(randomUUID())).rejects.toMatchObject({ code: "job_not_found" });
    await expect(retryJob("keine-uuid")).rejects.toMatchObject({ code: "job_not_found" });
  });

  it("getJobStats zaehlt je Status und erkennt faellige Jobs", async () => {
    const old = new Date(Date.now() - 10 * MINUTE);
    await enqueueJob("email.send", alertMessage, { runAt: old });
    await enqueueJob("email.send", alertMessage);
    await enqueueJob("email.send", alertMessage, { runAt: new Date(Date.now() + 60 * MINUTE) });
    await db.insert(jobs).values({ type: "maintenance.cleanup", status: "dead" });

    const stats = await getJobStats();
    expect(stats.byStatus).toEqual({ pending: 3, running: 0, done: 0, failed: 0, dead: 1 });
    expect(stats.total).toBe(4);
    expect(stats.due).toBe(2);
    expect(stats.oldestDueAt?.getTime()).toBe(old.getTime());
  });
});

describe("Integration: Schutz sensibler Daten und Tracking-Abruf", () => {
  beforeEach(async () => {
    await db.delete(jobs);
    vi.clearAllMocks();
  });

  it("leert die Nutzdaten von Mails mit Zugangslink nach dem Versand", async () => {
    const url = "https://shop.example/it/account/reset?token=GEHEIMES-TOKEN-0123456789abcdef";
    await enqueueJob("email.send", { to: "kunde@example.com", template: "password_reset", locale: "it", data: { url, expiresInMinutes: 60 }, entity: "user", entityId: "u1" });
    await enqueueJob("email.send", { to: "kunde@example.com", template: "email_verify", locale: "it", data: { url } });
    await enqueueJob("email.send", { to: "kunde@example.com", template: "order_confirmation", locale: "it", data: { orderId: randomUUID() } });
    expect(await runDueJobs()).toBe(3);

    const rows = await allJobs();
    expect(rows.every((r) => r.status === "done")).toBe(true);
    const stored = JSON.stringify(rows.map((r) => r.payload));
    expect(stored).not.toContain("GEHEIMES-TOKEN");
    expect(stored).not.toContain("kunde@example.com\",\"template\":\"password_reset");
    expect(rows[0]!.payload).toEqual({ template: "password_reset", locale: "it", entity: "user", entityId: "u1", redacted: true });
    expect(rows[1]!.payload).toEqual({ template: "email_verify", locale: "it", redacted: true });
    // Andere Mails bleiben fuer die Nachvollziehbarkeit unveraendert.
    expect(rows[2]!.payload).toMatchObject({ to: "kunde@example.com", template: "order_confirmation" });
    // Der Versand selbst hat den vollstaendigen Link erhalten.
    expect(mocks.sendEmail.mock.calls[0]![0]).toMatchObject({ data: { url } });
  });

  it("leert die Nutzdaten auch bei endgueltigem Scheitern und lehnt die Wiederholung ab", async () => {
    mocks.sendEmail.mockRejectedValueOnce(new Error("SMTP nicht erreichbar"));
    await enqueueJob(
      "email.send",
      { to: "kunde@example.com", template: "password_reset", locale: "de", data: { url: "https://shop.example/reset?token=abc" } },
      { maxAttempts: 1 },
    );
    await runDueJobs();
    const dead = (await allJobs()).find((r) => r.type === "email.send" && r.status === "dead")!;
    expect(dead.payload).toEqual({ template: "password_reset", locale: "de", redacted: true });
    await expect(retryJob(dead.id)).rejects.toMatchObject({ code: "job_not_retryable", details: { reason: "payload_redacted" } });
  });

  it("speichert Fehlertexte ohne Abfrageparameter, Adressen und Tokens", async () => {
    const error = new Error(
      'Failed query: insert into "email_log" ("to", "subject") values ($1, $2)\nparams: kunde@example.com,https://shop.example/reset?token=abcdefghijklmnopqrstuvwxyz0123456789ABCD',
    );
    (error as { cause?: unknown }).cause = new Error('duplicate key value violates unique constraint "email_log_pkey"');
    mocks.sendEmail.mockRejectedValueOnce(error);
    await enqueueJob("email.send", { to: "kunde@example.com", template: "order_confirmation", locale: "de", data: { orderId: randomUUID() } });
    await runDueJobs();
    const [row] = await allJobs();
    expect(row!.lastError).toContain('insert into "email_log"');
    expect(row!.lastError).toContain("email_log_pkey");
    expect(row!.lastError).not.toContain("kunde@example.com");
    expect(row!.lastError).not.toContain("abcdefghijklmnopqrstuvwxyz");
    expect(row!.lastError).not.toContain("token=");
  });

  it("supplier.poll_tracking ruft den Tracking-Abruf des Lieferantenmoduls auf und wird eingeplant", async () => {
    const purchaseOrderId = randomUUID();
    await enqueueJob("supplier.poll_tracking", { purchaseOrderId });
    expect(await runDueJobs()).toBe(1);
    expect(mocks.pollPurchaseOrderTracking).toHaveBeenCalledWith(purchaseOrderId);
    await expect(enqueueJob("supplier.poll_tracking", { purchaseOrderId: "keine-uuid" })).rejects.toMatchObject({ code: "job_payload_invalid" });

    await scheduleRecurring();
    expect(mocks.enqueueDueTrackingPolls).toHaveBeenCalledTimes(1);
  });
});
