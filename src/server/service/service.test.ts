import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth", async () => (await import("./test-helpers")).authMock());
vi.mock("@/server/jobs", async () => (await import("./test-helpers")).jobsMock());
vi.mock("@/server/notify", async () => (await import("./test-helpers")).notifyMock());
vi.mock("@/server/payments", async () => (await import("./test-helpers")).paymentsMock());
vi.mock("@/server/jobs/payloads", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/jobs/payloads")>();
  // Veraenderbare Kopie: Tests schalten das Service-Template ein und aus.
  // Das Template ist inzwischen fest registriert; das Set verhindert einen doppelten Eintrag.
  return { ...original, EMAIL_TEMPLATES: [...new Set<string>([...original.EMAIL_TEMPLATES, "service_notification"])] };
});

import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { orderCounters, orderItems, orders, returnRequests, supportTickets, ticketMessages, users } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { DomainError } from "@/server/contracts";
import { EMAIL_TEMPLATES } from "@/server/jobs/payloads";
import { shopSettingsSchema, updateSettings } from "@/server/settings";
import {
  addCustomerReply,
  addMessage,
  adminGetCustomer,
  adminGetReturnRequest,
  adminListCustomers,
  adminListReturnRequests,
  adminListTickets,
  adminListTicketsExtended,
  assignTicket,
  autoCloseResolvedTickets,
  canReturnTransition,
  canTicketTransition,
  createReturnRequest,
  createTicket,
  getOrderServiceInfoForUser,
  getPreferredLocale,
  getReturnEligibility,
  getTicketForCustomer,
  listPaymentStatusesForUser,
  listReturnRequestsForUser,
  listTicketsForUser,
  queueServiceEmail,
  refundReturnRequest,
  renderServiceNotification,
  setPreferredLocale,
  setReturnStatus,
  setTicketStatus,
  statusAfterMessage,
} from "./index";
import { addShipment, createOrder, createUser, createVariantRow, emailJobs, notifyCalls, recurring, refundCalls, sha256, stockOf } from "./test-helpers";

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<DomainError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
  return error as DomainError;
}

const DAY = 24 * 60 * 60 * 1000;
const templates = EMAIL_TEMPLATES as unknown as string[];

beforeEach(async () => {
  await createTestDb();
  notifyCalls.length = 0;
  refundCalls.length = 0;
  if (!templates.includes("service_notification")) templates.push("service_notification");
});
afterAll(async () => {
  await closeDb();
});

describe("Statusautomaten (rein)", () => {
  it("Ticket: automatische Wechsel nach Nachrichten", () => {
    expect(statusAfterMessage("open", "staff", false)).toBe("waiting_customer");
    expect(statusAfterMessage("waiting_customer", "customer", false)).toBe("waiting_staff");
    expect(statusAfterMessage("resolved", "customer", false)).toBe("waiting_staff");
    expect(statusAfterMessage("open", "staff", true)).toBe("open");
    expect(statusAfterMessage("closed", "customer", false)).toBe("closed");
    expect(canTicketTransition("closed", "resolved")).toBe(false);
    expect(canTicketTransition("closed", "open")).toBe(true);
  });

  it("Retoure: nur erlaubte Wechsel", () => {
    expect(canReturnTransition("requested", "approved")).toBe(true);
    expect(canReturnTransition("requested", "received")).toBe(false);
    expect(canReturnTransition("received", "refunded")).toBe(true);
    expect(canReturnTransition("closed", "requested")).toBe(false);
  });

  it("registriert die wiederkehrende Aufgabe zum Schliessen geloester Tickets", () => {
    expect(recurring).toContain("service.autoclose_resolved");
  });
});

describe("Tickets", () => {
  it("legt Gast-Tickets mit fortlaufender Nummer, gehashtem Token, erster Nachricht, Mail-Job und Betreiber-Meldung an", async () => {
    const first = await createTicket({ email: "Gast@Example.com", type: "question", subject: "Lieferzeit?", body: "Wie lange dauert es?", locale: "de" });
    const second = await createTicket({ email: "gast@example.com", type: "other", subject: "Noch etwas", body: "Text", locale: "de" });
    const year = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Rome", year: "numeric" }).format(new Date());
    expect(first.number).toBe(`T-${year}-000001`);
    expect(second.number).toBe(`T-${year}-000002`);
    expect(first.accessToken).toMatch(/^[A-Za-z0-9_-]{40,}$/);

    const db = await getDb();
    const row = (await db.select().from(supportTickets).where(eq(supportTickets.id, first.ticketId)))[0]!;
    expect(row.email).toBe("gast@example.com");
    expect(row.accessTokenHash).toBe(sha256(first.accessToken!));
    expect(row.status).toBe("open");
    const counter = (await db.select().from(orderCounters).where(eq(orderCounters.kind, "ticket")))[0]!;
    expect(counter.lastNumber).toBe(2);

    const mails = await emailJobs("ticket_received");
    expect(mails).toHaveLength(2);
    const payload = mails[0]!.payload as { to: string; template: string; data: { accessToken?: string } };
    expect(payload.template).toBe("service_notification");
    expect(payload.to).toBe("gast@example.com");
    expect(notifyCalls.map((c) => c.kind)).toEqual(["ticket_created", "ticket_created"]);
  });

  it("angemeldete Kunden erhalten kein Token; Bestellbezug nur zur eigenen Bestellung", async () => {
    const owner = await createUser();
    const other = await createUser();
    const order = await createOrder({ userId: owner.id, email: owner.email });
    const created = await createTicket({ email: owner.email, userId: owner.id, orderId: order.id, type: "complaint", subject: "Defekt", body: "Kaputt angekommen", locale: "it" });
    expect(created.accessToken).toBeNull();
    const db = await getDb();
    expect((await db.select().from(supportTickets).where(eq(supportTickets.id, created.ticketId)))[0]!.priority).toBe("high");

    await expectDomainError(createTicket({ email: other.email, userId: other.id, orderId: order.id, type: "complaint", subject: "Fremd", body: "x", locale: "it" }), "order_not_found");
    // Gast mit der E-Mail der Bestellung darf sich auf sie beziehen, mit anderer E-Mail nicht.
    const guestOrder = await createOrder({ email: "g@example.com" });
    await expect(createTicket({ email: "G@example.com", orderId: guestOrder.id, type: "delivery", subject: "Paket?", body: "Wo?", locale: "it" })).resolves.toBeTruthy();
    await expectDomainError(createTicket({ email: "x@example.com", orderId: guestOrder.id, type: "delivery", subject: "Paket?", body: "Wo?", locale: "it" }), "order_not_found");
  });

  it("Kundenansicht: nur eigene Tickets, Gast nur mit passendem Token, ohne interne Notizen", async () => {
    const owner = await createUser();
    const other = await createUser();
    const staff = await createUser({ role: "support" });
    const own = await createTicket({ email: owner.email, userId: owner.id, type: "question", subject: "Frage", body: "Hallo", locale: "de" });
    await addMessage({ ticketId: own.ticketId, authorType: "staff", authorId: staff.id, body: "Interne Notiz", internal: true });
    await addMessage({ ticketId: own.ticketId, authorType: "staff", authorId: staff.id, body: "Antwort an Kunde" });

    const view = await getTicketForCustomer({ ticketId: own.ticketId, userId: owner.id });
    expect(view?.messages.map((m) => m.body)).toEqual(["Hallo", "Antwort an Kunde"]);
    expect(view?.messages.every((m) => !m.internal)).toBe(true);
    // Mitarbeiternamen werden Kunden nicht gezeigt.
    expect(view?.messages[1]?.authorName).toBeNull();
    expect(await getTicketForCustomer({ ticketId: own.ticketId, userId: other.id })).toBeNull();

    const guest = await createTicket({ email: "gast@example.com", type: "question", subject: "Gastfrage", body: "Hi", locale: "en" });
    expect(await getTicketForCustomer({ number: guest.number, accessToken: guest.accessToken! })).not.toBeNull();
    expect(await getTicketForCustomer({ number: guest.number.toLowerCase(), accessToken: guest.accessToken! })).not.toBeNull();
    expect(await getTicketForCustomer({ number: guest.number, accessToken: "x".repeat(43) })).toBeNull();
    // Konto-Tickets haben keinen Gastzugang.
    expect(await getTicketForCustomer({ number: own.number, accessToken: guest.accessToken! })).toBeNull();

    expect((await listTicketsForUser(owner.id)).map((t) => t.id)).toEqual([own.ticketId]);
    expect(await listTicketsForUser(other.id)).toEqual([]);
  });

  it("Statusautomat bei Nachrichten, Antwort-Mail nur fuer oeffentliche Mitarbeiterantworten, geschlossen = keine Kundenantwort", async () => {
    const owner = await createUser();
    const staff = await createUser({ role: "staff" });
    const t = await createTicket({ email: owner.email, userId: owner.id, type: "question", subject: "Frage", body: "Hallo", locale: "de" });
    const db = await getDb();
    const status = async () => (await db.select().from(supportTickets).where(eq(supportTickets.id, t.ticketId)))[0]!.status;

    await addMessage({ ticketId: t.ticketId, authorType: "staff", authorId: staff.id, body: "Notiz", internal: true });
    expect(await status()).toBe("open");
    expect(await emailJobs("ticket_reply")).toHaveLength(0);

    await addMessage({ ticketId: t.ticketId, authorType: "staff", authorId: staff.id, body: "Antwort" });
    expect(await status()).toBe("waiting_customer");
    expect(await emailJobs("ticket_reply")).toHaveLength(1);

    await addCustomerReply({ ticketId: t.ticketId, userId: owner.id }, "Danke, noch eine Frage");
    expect(await status()).toBe("waiting_staff");
    expect(notifyCalls.some((c) => c.kind === "ticket_customer_reply")).toBe(true);

    await setTicketStatus(t.ticketId, "resolved", staff.id);
    expect(await status()).toBe("resolved");
    expect(await emailJobs("ticket_resolved")).toHaveLength(1);
    await addCustomerReply({ ticketId: t.ticketId, userId: owner.id }, "Doch nicht geloest");
    expect(await status()).toBe("waiting_staff");

    await setTicketStatus(t.ticketId, "closed", staff.id);
    await expectDomainError(addCustomerReply({ ticketId: t.ticketId, userId: owner.id }, "Hallo?"), "ticket_closed");
    await expectDomainError(addMessage({ ticketId: t.ticketId, authorType: "staff", authorId: staff.id, body: "Antwort" }), "ticket_closed");
    await expectDomainError(setTicketStatus(t.ticketId, "resolved", staff.id), "invalid_transition");
    // Interne Notizen bleiben auch bei geschlossenen Tickets moeglich.
    await addMessage({ ticketId: t.ticketId, authorType: "staff", authorId: staff.id, body: "Abschlussnotiz", internal: true });
    await setTicketStatus(t.ticketId, "open", staff.id);
    expect(await status()).toBe("open");
  });

  it("fremde Kunden koennen nicht antworten", async () => {
    const owner = await createUser();
    const other = await createUser();
    const t = await createTicket({ email: owner.email, userId: owner.id, type: "question", subject: "Frage", body: "Hallo", locale: "de" });
    await expectDomainError(addCustomerReply({ ticketId: t.ticketId, userId: other.id }, "Fremd"), "ticket_access_denied");
    const db = await getDb();
    expect(await db.select().from(ticketMessages).where(eq(ticketMessages.ticketId, t.ticketId))).toHaveLength(1);
  });

  it("Zuweisung nur an Kundenservice-Rollen; Posteingang filtert und sucht", async () => {
    const owner = await createUser();
    const agent = await createUser({ role: "support", name: "Giulia" });
    const accountant = await createUser({ role: "accounting" });
    const a = await createTicket({ email: owner.email, userId: owner.id, type: "question", subject: "Lieferzeit", body: "x", locale: "de" });
    const b = await createTicket({ email: "zweite@example.com", type: "payment", subject: "Zahlung doppelt", body: "x", locale: "de" });
    await expectDomainError(assignTicket(a.ticketId, accountant.id, agent.id), "validation");
    await expectDomainError(assignTicket(a.ticketId, owner.id, agent.id), "validation");
    await assignTicket(a.ticketId, agent.id, agent.id);

    const mine = await adminListTicketsExtended({ assignedTo: agent.id });
    expect(mine.items.map((t) => t.id)).toEqual([a.ticketId]);
    expect(mine.items[0]?.assignedName).toBe("Giulia");
    expect((await adminListTickets({ assignedTo: "none" })).items.map((t) => t.id)).toEqual([b.ticketId]);
    expect((await adminListTickets({ type: "payment" })).items.map((t) => t.id)).toEqual([b.ticketId]);
    expect((await adminListTickets({ search: "zweite@" })).items.map((t) => t.id)).toEqual([b.ticketId]);
    // Zahlungsfragen haben hohe Prioritaet und stehen oben.
    expect((await adminListTickets()).items[0]?.id).toBe(b.ticketId);
    await assignTicket(a.ticketId, null, agent.id);
    expect((await adminListTicketsExtended({ assignedTo: agent.id })).total).toBe(0);
  });

  it("schliesst geloeste Tickets nach 14 Tagen automatisch (idempotent)", async () => {
    const staff = await createUser({ role: "admin" });
    const t = await createTicket({ email: "a@example.com", type: "question", subject: "Frage", body: "x", locale: "it" });
    await setTicketStatus(t.ticketId, "resolved", staff.id);
    const db = await getDb();
    await db.update(supportTickets).set({ resolvedAt: new Date(Date.now() - 15 * DAY) }).where(eq(supportTickets.id, t.ticketId));
    expect(await autoCloseResolvedTickets()).toBe(1);
    expect(await autoCloseResolvedTickets()).toBe(0);
    expect((await db.select().from(supportTickets).where(eq(supportTickets.id, t.ticketId)))[0]!.status).toBe("closed");
  });

  it("reiht ohne registriertes Mail-Template nichts ein", async () => {
    templates.splice(templates.indexOf("service_notification"), 1);
    const t = await createTicket({ email: "a@example.com", type: "question", subject: "Frage", body: "x", locale: "it" });
    expect(await emailJobs()).toHaveLength(0);
    expect(await queueServiceEmail({ to: "a@example.com", locale: "it", data: { kind: "ticket_reply", ticketId: t.ticketId }, entity: "support_ticket", entityId: t.ticketId })).toBe("unavailable");
  });
});

describe("Retouren", () => {
  it("legt eine Retoure zu eigener, zugestellter Bestellung innerhalb der Frist an", async () => {
    const owner = await createUser();
    const order = await createOrder({ userId: owner.id, email: owner.email, deliveredAt: new Date(Date.now() - 3 * DAY) });
    const eligibility = await getReturnEligibility({ orderId: order.id, userId: owner.id });
    expect(eligibility.withdrawalOpen).toBe(true);
    expect(eligibility.withdrawalDays).toBe(14);
    expect(eligibility.items.map((i) => i.available)).toEqual([2, 1]);

    const created = await createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: order.itemIds[0]!, quantity: 1 }] });
    expect(created.number).toMatch(/^R-\d{4}-000001$/);
    const list = await listReturnRequestsForUser(owner.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ status: "requested", kind: "return", orderNumber: order.number, items: [{ orderItemId: order.itemIds[0], quantity: 1, name: "Lampada" }] });
    expect(await emailJobs("return_received")).toHaveLength(1);
    expect(notifyCalls.map((c) => c.kind)).toContain("return_requested");

    // Restmenge: 1 Lampe und 1 Kabel; mehr ist nicht moeglich.
    await expectDomainError(
      createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: order.itemIds[0]!, quantity: 2 }] }),
      "return_quantity_exceeded",
    );
    const after = await getReturnEligibility({ orderId: order.id, userId: owner.id });
    expect(after.items.map((i) => i.available)).toEqual([1, 1]);
  });

  it("verweigert fremde Bestellungen, fremde Positionen und falsche Gast-Token", async () => {
    const owner = await createUser();
    const other = await createUser();
    const order = await createOrder({ userId: owner.id, email: owner.email });
    const foreign = await createOrder({ userId: other.id, email: other.email });
    await expectDomainError(createReturnRequest({ orderId: order.id, userId: other.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: order.itemIds[0]!, quantity: 1 }] }), "order_not_found");
    await expectDomainError(createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: foreign.itemIds[0]!, quantity: 1 }] }), "return_not_allowed");
    await expectDomainError(getReturnEligibility({ orderId: order.id, userId: other.id }), "order_not_found");
    expect(await listReturnRequestsForUser(other.id)).toEqual([]);

    const guestOrder = await createOrder({ email: "gast@example.com" });
    await expectDomainError(
      createReturnRequest({ orderId: guestOrder.id, orderAccess: { orderNumber: guestOrder.number, accessToken: "y".repeat(32) }, kind: "return", reason: "withdrawal", items: [{ orderItemId: guestOrder.itemIds[1]!, quantity: 1 }] }),
      "order_not_found",
    );
    // Token einer anderen Bestellung passt nicht zu dieser Bestellung.
    await expectDomainError(
      createReturnRequest({ orderId: guestOrder.id, orderAccess: { orderNumber: order.number, accessToken: order.accessToken }, kind: "return", reason: "withdrawal", items: [{ orderItemId: guestOrder.itemIds[1]!, quantity: 1 }] }),
      "order_not_found",
    );
    const ok = await createReturnRequest({
      orderId: guestOrder.id,
      orderAccess: { orderNumber: guestOrder.number, accessToken: guestOrder.accessToken },
      kind: "return",
      reason: "withdrawal",
      items: [{ orderItemId: guestOrder.itemIds[1]!, quantity: 1 }],
    });
    expect(ok.number).toMatch(/^R-/);
  });

  it("Widerrufsfrist aus settings.legal.withdrawalDays; Reklamation bleibt 24 Monate moeglich; unbezahlt nie", async () => {
    const owner = await createUser();
    const late = await createOrder({ userId: owner.id, email: owner.email, deliveredAt: new Date(Date.now() - 20 * DAY) });
    await expectDomainError(createReturnRequest({ orderId: late.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: late.itemIds[1]!, quantity: 1 }] }), "return_not_allowed");
    await expect(
      createReturnRequest({ orderId: late.id, userId: owner.id, kind: "complaint", reason: "defect", items: [{ orderItemId: late.itemIds[1]!, quantity: 1 }] }),
    ).resolves.toBeTruthy();

    await updateSettings({ legal: { withdrawalDays: 30 } });
    expect(shopSettingsSchema.parse({}).legal.withdrawalDays).toBe(14);
    await expect(
      createReturnRequest({ orderId: late.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: late.itemIds[0]!, quantity: 1 }] }),
    ).resolves.toBeTruthy();

    // Vor der Zustellung (Datum unbekannt) ist der Widerruf schon moeglich, die Frist beginnt erst danach.
    const shipped = await createOrder({ userId: owner.id, email: owner.email, status: "shipped", deliveredAt: null });
    const eligibility = await getReturnEligibility({ orderId: shipped.id, userId: owner.id });
    expect(eligibility).toMatchObject({ withdrawalOpen: true, withdrawalDeadline: null });

    const unpaid = await createOrder({ userId: owner.id, email: owner.email, paid: false });
    await expectDomainError(createReturnRequest({ orderId: unpaid.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: unpaid.itemIds[0]!, quantity: 1 }] }), "return_not_allowed");
  });

  it("Statusautomat: Genehmigung mit Ruecksendehinweisen, erstattet nur mit Erstattung", async () => {
    const owner = await createUser();
    const staff = await createUser({ role: "support" });
    const order = await createOrder({ userId: owner.id, email: owner.email });
    const { returnRequestId } = await createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: order.itemIds[1]!, quantity: 1 }] });
    await expectDomainError(setReturnStatus(returnRequestId, "received", staff.id), "return_invalid_transition");
    await expectDomainError(setReturnStatus(returnRequestId, "approved", staff.id, { labelUrl: "javascript:alert(1)" }), "validation");
    await setReturnStatus(returnRequestId, "approved", staff.id, { staffNote: "Bitte Originalverpackung", labelUrl: "https://carrier.example/label.pdf" });
    expect(await emailJobs("return_approved")).toHaveLength(1);
    await setReturnStatus(returnRequestId, "received", staff.id);
    await expectDomainError(setReturnStatus(returnRequestId, "refunded", staff.id), "return_invalid_transition");
    const db = await getDb();
    const row = (await db.select().from(returnRequests).where(eq(returnRequests.id, returnRequestId)))[0]!;
    expect(row).toMatchObject({ status: "received", staffNote: "Bitte Originalverpackung", labelUrl: "https://carrier.example/label.pdf" });
    expect(row.approvedAt).toBeInstanceOf(Date);
    expect(row.receivedAt).toBeInstanceOf(Date);
  });

  it("Erstattung aus den Positionen (Rabatt schon in den Positionen, kein zweiter Abzug), vollstaendiger Widerruf inkl. Versand; Bestand bleibt unveraendert", async () => {
    const owner = await createUser();
    const staff = await createUser({ role: "admin" });
    const variantId = await createVariantRow(5);
    // Rabatt 10 % auf die Ware. Wie checkout/place-order.ts: Positionsbetraege sind bereits rabattiert
    // (Lampe 2 x 20,00 -> 36,00; Kabel 10,00 -> 9,00), dazu 5,00 Versand = 50,00.
    const order = await createOrder({ userId: owner.id, email: owner.email, discountNetCents: 410, totalCents: 5000, variantId });
    const db = await getDb();
    await db.update(orderItems).set({ grossCents: 3600, unitGrossCents: 1800, netCents: 2951, vatCents: 649 }).where(eq(orderItems.id, order.itemIds[0]!));
    await db.update(orderItems).set({ grossCents: 900, unitGrossCents: 900, netCents: 738, vatCents: 162 }).where(eq(orderItems.id, order.itemIds[1]!));

    const first = await createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: order.itemIds[0]!, quantity: 1 }] });
    await setReturnStatus(first.returnRequestId, "approved", staff.id);
    await setReturnStatus(first.returnRequestId, "received", staff.id);
    const detail = await adminGetReturnRequest(first.returnRequestId);
    // 3600 * 1 / 2 = 1800 (frueher zusaetzlich * 0,9 = 1620: Rabatt doppelt abgezogen)
    expect(detail?.refund).toMatchObject({ itemsCents: 1800, shippingCents: 0, amountCents: 1800, fullReturn: false, remainingCents: 5000 });
    const refunded = await refundReturnRequest(first.returnRequestId, staff.id);
    expect(refunded.amountCents).toBe(1800);
    expect(refundCalls).toEqual([{ orderId: order.id, amountCents: 1800, reason: expect.stringContaining("return R-") }]);
    expect((await adminGetReturnRequest(first.returnRequestId))?.status).toBe("refunded");
    expect(await emailJobs("return_refunded")).toHaveLength(1);
    await expectDomainError(refundReturnRequest(first.returnRequestId, staff.id), "return_invalid_transition");

    // Rest der Bestellung: komplette Bestellung zurueck -> gesamter Restbetrag (inkl. Versand).
    const second = await createReturnRequest({
      orderId: order.id,
      userId: owner.id,
      kind: "return",
      reason: "withdrawal",
      items: [
        { orderItemId: order.itemIds[0]!, quantity: 1 },
        { orderItemId: order.itemIds[1]!, quantity: 1 },
      ],
    });
    await setReturnStatus(second.returnRequestId, "approved", staff.id);
    await setReturnStatus(second.returnRequestId, "received", staff.id);
    const secondDetail = await adminGetReturnRequest(second.returnRequestId);
    expect(secondDetail?.refund).toMatchObject({ fullReturn: true, remainingCents: 3200, amountCents: 3200 });
    expect(secondDetail?.refund.itemsCents).toBe(2700);
    expect(secondDetail?.refund.shippingCents).toBe(500);
    await refundReturnRequest(second.returnRequestId, staff.id);
    expect(refundCalls.map((c) => c.amountCents)).toEqual([1800, 3200]);
    // Dropshipping: keine automatische Bestandsbuchung.
    expect(await stockOf(variantId)).toBe(5);
  });

  it("keine Vollerstattung samt Versand, solange andere Retouren nur beantragt, genehmigt oder ohne Erstattung geschlossen sind", async () => {
    const owner = await createUser();
    const staff = await createUser({ role: "admin" });
    for (const otherState of ["requested", "approved", "closed"] as const) {
      refundCalls.length = 0;
      const order = await createOrder({ userId: owner.id, email: owner.email });
      // R1: beide Lampen - nur beantragt / genehmigt / ohne Ruecksendung geschlossen.
      const r1 = await createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: order.itemIds[0]!, quantity: 2 }] });
      if (otherState !== "requested") await setReturnStatus(r1.returnRequestId, otherState, staff.id);
      // R2: das Kabel geht ein.
      const r2 = await createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: order.itemIds[1]!, quantity: 1 }] });
      await setReturnStatus(r2.returnRequestId, "approved", staff.id);
      await setReturnStatus(r2.returnRequestId, "received", staff.id);
      const detail = await adminGetReturnRequest(r2.returnRequestId);
      expect(detail?.refund, otherState).toMatchObject({ fullReturn: false, itemsCents: 1000, shippingCents: 0, amountCents: 1000, remainingCents: 5500 });
      expect((await refundReturnRequest(r2.returnRequestId, staff.id)).amountCents).toBe(1000);
      expect(refundCalls.map((c) => c.amountCents)).toEqual([1000]);
    }
  });

  it("eingegangene Retoure der uebrigen Ware ergibt die Vollerstattung inkl. Versand", async () => {
    const owner = await createUser();
    const staff = await createUser({ role: "admin" });
    const order = await createOrder({ userId: owner.id, email: owner.email });
    const r1 = await createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: order.itemIds[0]!, quantity: 2 }] });
    await setReturnStatus(r1.returnRequestId, "approved", staff.id);
    await setReturnStatus(r1.returnRequestId, "received", staff.id);
    const r2 = await createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: order.itemIds[1]!, quantity: 1 }] });
    await setReturnStatus(r2.returnRequestId, "approved", staff.id);
    await setReturnStatus(r2.returnRequestId, "received", staff.id);
    expect((await adminGetReturnRequest(r2.returnRequestId))?.refund).toMatchObject({ fullReturn: true, amountCents: 5500, itemsCents: 1000, shippingCents: 4500 });
  });

  it("ohne Erstattung geschlossene (auch abgelehnt-dann-geschlossene) Antraege geben die Menge wieder frei; erstattete nicht", async () => {
    const owner = await createUser();
    const staff = await createUser({ role: "admin" });
    const order = await createOrder({ userId: owner.id, email: owner.email });
    const lamp = order.itemIds[0]!;
    const available = async () => (await getReturnEligibility({ orderId: order.id, userId: owner.id })).items[0]!.available;

    const closed = await createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: lamp, quantity: 2 }] });
    expect(await available()).toBe(0);
    await setReturnStatus(closed.returnRequestId, "closed", staff.id);
    expect(await available()).toBe(2);

    const rejected = await createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: lamp, quantity: 2 }] });
    await setReturnStatus(rejected.returnRequestId, "rejected", staff.id);
    await setReturnStatus(rejected.returnRequestId, "closed", staff.id);
    expect(await available()).toBe(2);

    const refunded = await createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: lamp, quantity: 1 }] });
    await setReturnStatus(refunded.returnRequestId, "approved", staff.id);
    await setReturnStatus(refunded.returnRequestId, "received", staff.id);
    await refundReturnRequest(refunded.returnRequestId, staff.id);
    await setReturnStatus(refunded.returnRequestId, "closed", staff.id);
    expect(await available()).toBe(1);
  });

  it("Verwaltungsliste filtert nach Status und Art", async () => {
    const owner = await createUser();
    const order = await createOrder({ userId: owner.id, email: owner.email });
    await createReturnRequest({ orderId: order.id, userId: owner.id, kind: "complaint", reason: "damaged", items: [{ orderItemId: order.itemIds[1]!, quantity: 1 }] });
    expect((await adminListReturnRequests({ kind: "complaint" })).total).toBe(1);
    expect((await adminListReturnRequests({ kind: "return" })).total).toBe(0);
    expect((await adminListReturnRequests({ status: "requested" })).items[0]?.kind).toBe("complaint");
  });
});

describe("Kundenportal und Kundenliste", () => {
  it("Zahlungs-, Erstattungs- und Versandstatus nur fuer die eigene Bestellung", async () => {
    const owner = await createUser();
    const other = await createUser();
    const order = await createOrder({ userId: owner.id, email: owner.email, status: "shipped", deliveredAt: null });
    await addShipment(order.id, { carrier: "BRT", trackingNumber: "123456", trackingUrl: "https://tracking.example/123456" });
    const info = await getOrderServiceInfoForUser(owner.id, order.id);
    expect(info?.payment).toMatchObject({ status: "succeeded", method: "card", amountCents: 5500 });
    expect(info?.shipments).toEqual([expect.objectContaining({ carrier: "BRT", trackingNumber: "123456", state: "in_transit", deliveredAt: null })]);
    expect(await getOrderServiceInfoForUser(other.id, order.id)).toBeNull();
    expect(await listPaymentStatusesForUser(owner.id)).toEqual({ [order.id]: "succeeded" });
    expect(await listPaymentStatusesForUser(other.id)).toEqual({});
  });

  it("speichert die bevorzugte Sprache", async () => {
    const owner = await createUser();
    expect(await getPreferredLocale(owner.id)).toBeNull();
    await setPreferredLocale(owner.id, "de");
    expect(await getPreferredLocale(owner.id)).toBe("de");
    const db = await getDb();
    expect((await db.select().from(users).where(eq(users.id, owner.id)))[0]).toMatchObject({ preferredLocale: "de", locale: "de" });
  });

  it("Umsatz je Kunde = bezahlt minus erstattet, ohne stornierte/unbezahlte Bestellungen", async () => {
    const owner = await createUser({ name: "Anna Verdi" });
    await createUser({ role: "support" });
    await createOrder({ userId: owner.id, email: owner.email });
    const refundedOrder = await createOrder({ userId: owner.id, email: owner.email });
    await createOrder({ userId: owner.id, email: owner.email, paid: false });
    const db = await getDb();
    await db.update(orders).set({ refundedCents: 1500, status: "partially_refunded" }).where(eq(orders.id, refundedOrder.id));
    await createTicket({ email: owner.email, userId: owner.id, type: "question", subject: "Frage", body: "x", locale: "it" });

    const list = await adminListCustomers({ search: "verdi" });
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({ id: owner.id, orderCount: 3, revenueCents: 5500 + 5500 - 1500, openTickets: 1 });
    // Mitarbeitende erscheinen nicht in der Kundenliste.
    expect((await adminListCustomers()).items.every((c) => c.id === owner.id)).toBe(true);

    const detail = await adminGetCustomer(owner.id);
    expect(detail).toMatchObject({ revenueCents: 9500, paidOrderCount: 2, refundedCents: 1500 });
    expect(detail?.orders).toHaveLength(3);
    expect(detail?.tickets).toHaveLength(1);
  });
});

describe("Benachrichtigungs-Mails", () => {
  it("Eingangsbestaetigung fuer Gaeste mit persoenlichem Link in der Sprache des Tickets", async () => {
    const settings = shopSettingsSchema.parse({});
    const created = await createTicket({ email: "gast@example.com", type: "question", subject: "Lieferzeit", body: "x", locale: "de" });
    const mail = await renderServiceNotification(
      { kind: "ticket_received", ticketId: created.ticketId, accessToken: created.accessToken },
      { locale: "it", settings, appUrl: "https://shop.example/" },
    );
    expect(mail.locale).toBe("de");
    expect(mail.subject).toBe(`Anfrage ${created.number} eingegangen`);
    const button = mail.blocks.find((b) => b.kind === "button");
    expect(button && "url" in button ? button.url : "").toBe(
      `https://shop.example/de/support/ticket?number=${created.number}&token=${encodeURIComponent(created.accessToken!)}`,
    );
  });

  it("Eingangsbestaetigung an Gaeste spiegelt den frei eingegebenen Betreff nicht zurueck (Konto-Tickets schon)", async () => {
    const settings = shopSettingsSchema.parse({});
    const ctx = { locale: "it" as const, settings, appUrl: "https://shop.example" };
    const phishing = "Konto gesperrt - jetzt bestaetigen unter evil.example";
    const guest = await createTicket({ email: "opfer@example.com", type: "question", subject: phishing, body: "x", locale: "de" });
    const guestMail = await renderServiceNotification({ kind: "ticket_received", ticketId: guest.ticketId, accessToken: guest.accessToken }, ctx);
    expect(JSON.stringify(guestMail)).not.toContain("evil.example");
    expect(guestMail.subject).toBe(`Anfrage ${guest.number} eingegangen`);

    // Gast mit passender Bestell-E-Mail: die Bestellnummer erscheint weiterhin.
    const order = await createOrder({ email: "kaeufer@example.com" });
    const linked = await createTicket({ email: "kaeufer@example.com", orderId: order.id, type: "delivery", subject: phishing, body: "x", locale: "de" });
    const linkedMail = await renderServiceNotification({ kind: "ticket_received", ticketId: linked.ticketId, accessToken: linked.accessToken }, ctx);
    expect(JSON.stringify(linkedMail)).not.toContain("evil.example");
    expect(linkedMail.blocks).toContainEqual({ kind: "pairs", rows: [expect.objectContaining({ value: order.number })] });

    const owner = await createUser();
    const own = await createTicket({ email: owner.email, userId: owner.id, type: "question", subject: "Lieferzeit Lampe", body: "x", locale: "de" });
    const ownMail = await renderServiceNotification({ kind: "ticket_received", ticketId: own.ticketId }, ctx);
    expect(JSON.stringify(ownMail)).toContain("Lieferzeit Lampe");
  });

  it("begrenzt Gast-Tickets (und damit Bestaetigungsmails) je Empfaengeradresse, unabhaengig von der IP", async () => {
    for (let i = 0; i < 3; i += 1) {
      await createTicket({ email: "opfer@example.com", type: "question", subject: `Frage ${i}`, body: "x", locale: "it" });
    }
    await expectDomainError(createTicket({ email: "OPFER@example.com", type: "question", subject: "Spam", body: "x", locale: "it" }), "rate_limited");
    expect(await emailJobs("ticket_received")).toHaveLength(3);
    const db = await getDb();
    expect(await db.select().from(supportTickets)).toHaveLength(3);
    // Andere Adressen und angemeldete Kunden sind nicht betroffen.
    await expect(createTicket({ email: "andere@example.com", type: "question", subject: "Frage", body: "x", locale: "it" })).resolves.toBeTruthy();
    const owner = await createUser({ email: "konto@example.com" });
    for (let i = 0; i < 4; i += 1) {
      await createTicket({ email: owner.email, userId: owner.id, type: "question", subject: `Frage ${i}`, body: "x", locale: "it" });
    }
  });

  it("Genehmigung nennt die Ruecksendeadresse nur, wenn sie gepflegt ist", async () => {
    const owner = await createUser();
    const staff = await createUser({ role: "support" });
    const order = await createOrder({ userId: owner.id, email: owner.email, locale: "en" });
    const { returnRequestId } = await createReturnRequest({ orderId: order.id, userId: owner.id, kind: "return", reason: "withdrawal", items: [{ orderItemId: order.itemIds[1]!, quantity: 1 }] });
    await setReturnStatus(returnRequestId, "approved", staff.id);

    const empty = shopSettingsSchema.parse({});
    const withoutAddress = await renderServiceNotification({ kind: "return_approved", returnRequestId }, { locale: "it", settings: empty, appUrl: "https://shop.example" });
    expect(withoutAddress.locale).toBe("en");
    expect(withoutAddress.blocks).toContainEqual({ kind: "note", text: expect.stringContaining("return address separately") });

    const configured = shopSettingsSchema.parse({ company: { legalName: "NEXORA SRL", address: { line1: "Via Milano 5", postalCode: "00100", city: "Roma", country: "IT" } } });
    const withAddress = await renderServiceNotification({ kind: "return_approved", returnRequestId }, { locale: "it", settings: configured, appUrl: "https://shop.example" });
    expect(withAddress.blocks).toContainEqual({ kind: "lines", title: "Return address", lines: expect.arrayContaining(["NEXORA SRL", "Via Milano 5", "00100 Roma"]) });
  });
});
