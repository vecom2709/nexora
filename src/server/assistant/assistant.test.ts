import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth", async () => (await import("@/server/service/test-helpers")).authMock());
vi.mock("@/server/jobs", async () => (await import("@/server/service/test-helpers")).jobsMock());
vi.mock("@/server/notify", async () => (await import("@/server/service/test-helpers")).notifyMock());
vi.mock("@/server/payments", async () => (await import("@/server/service/test-helpers")).paymentsMock());

import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { supportTickets } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { addShipment, createOrder, createUser } from "@/server/service/test-helpers";
import { answer, answerQuestion, createFaqEntry, deleteFaqEntry, escalateConversation, listFaqEntries, parseKeywordList, setFaqEntryActive, updateFaqEntry } from "./index";
import { detectIntents } from "./intents";
import { assistantLanguage, extractEmail, extractOrderNumber, normalize, similarity, terms } from "./text";

beforeEach(async () => {
  await createTestDb();
});
afterAll(async () => {
  await closeDb();
});

async function seedFaq() {
  await createFaqEntry({ locale: "de", question: "Wie lange dauert der Versand?", answer: "Der Versand dauert laut Lieferant 5 bis 8 Werktage.", keywords: ["lieferzeit", "versanddauer"] });
  await createFaqEntry({ locale: "de", question: "Welche Zahlungsarten gibt es?", answer: "Kreditkarte über Stripe.", keywords: ["bezahlen", "zahlung", "kreditkarte"] });
  await createFaqEntry({ locale: "it", question: "Quanto costa la spedizione?", answer: "I costi di spedizione sono indicati nel carrello.", keywords: ["costi spedizione"] });
  await createFaqEntry({ locale: "en", question: "How can I pay?", answer: "By credit card via Stripe.", keywords: ["payment", "pay"] });
}

describe("Textabgleich (rein)", () => {
  it("normalisiert, entfernt Stoppwoerter und findet verwandte Woerter", () => {
    expect(normalize("Wie lange dauert´s?  Lieferzeit!")).toBe("wie lange dauert s lieferzeit");
    expect(terms("Wie lange dauert der Versand?")).toEqual(expect.arrayContaining(["lang", "dauert", "versand"]));
    const shipping = { question: "Wie lange dauert der Versand?", keywords: ["lieferzeit"] };
    const payment = { question: "Welche Zahlungsarten gibt es?", keywords: ["bezahlen"] };
    expect(similarity("Wie lange ist die Lieferzeit?", shipping)).toBeGreaterThan(similarity("Wie lange ist die Lieferzeit?", payment));
    expect(similarity("", shipping)).toBe(0);
  });

  it("erkennt Bestellnummern, E-Mail-Adressen, Sprache und Absichten", () => {
    expect(extractOrderNumber("meine Bestellung o-2026-123 bitte")).toBe("O-2026-000123");
    expect(extractOrderNumber("keine Nummer")).toBeNull();
    expect(extractEmail("Mail: Mario.Rossi@Example.com")).toBe("mario.rossi@example.com");
    expect(assistantLanguage("fr")).toBe("en");
    expect(assistantLanguage("es")).toBe("en");
    expect(assistantLanguage("de")).toBe("de");
    expect(detectIntents("Dov'è il mio ordine?").orderLookup).toBe(true);
    expect(detectIntents("Ich möchte etwas zurücksenden").returnRequest).toBe(true);
    expect(detectIntents("I want to speak to a human").human).toBe(true);
  });
});

describe("FAQ-Pflege", () => {
  it("legt an, aendert, deaktiviert und loescht Eintraege; Schluesselwoerter werden bereinigt", async () => {
    const entry = await createFaqEntry({ locale: "it", question: "Come posso pagare?", answer: "Con carta tramite Stripe.", keywords: ["Pagamento", "pagamento", "carta"] });
    expect(entry.keywords).toEqual(["pagamento", "carta"]);
    await updateFaqEntry(entry.id, { locale: "it", question: "Come posso pagare?", answer: "Carta di credito.", keywords: parseKeywordList("pagare, carta; stripe") });
    expect((await listFaqEntries({ locale: "it" }))[0]).toMatchObject({ answer: "Carta di credito.", keywords: ["pagare", "carta", "stripe"] });
    await setFaqEntryActive(entry.id, false);
    expect(await listFaqEntries({ locale: "it" })).toHaveLength(0);
    expect(await listFaqEntries({ locale: "it", includeInactive: true })).toHaveLength(1);
    await deleteFaqEntry(entry.id);
    expect(await listFaqEntries({ includeInactive: true })).toHaveLength(0);
    await expect(createFaqEntry({ locale: "fr" as never, question: "Question?", answer: "Réponse." })).rejects.toMatchObject({ code: "validation" });
  });
});

describe("Antworten", () => {
  it("beantwortet FAQ in der Sprache des Shops mit Quelle", async () => {
    await seedFaq();
    const result = await answerQuestion("Wie lange ist die Lieferzeit?", "de");
    expect(result).toMatchObject({ intent: "faq", escalate: false, answer: "Der Versand dauert laut Lieferant 5 bis 8 Werktage." });
    expect(result.sources).toHaveLength(1);
    const contract = await answer("Wie kann ich mit Kreditkarte bezahlen?", "de");
    expect(contract).toEqual({ answer: "Kreditkarte über Stripe.", sources: [expect.objectContaining({ question: "Welche Zahlungsarten gibt es?" })], escalate: false });
  });

  it("fr/es antworten auf Englisch; ohne Treffer: 'weiss ich nicht' und Weiterleitung", async () => {
    await seedFaq();
    expect((await answerQuestion("How can I pay with my card?", "fr")).answer).toBe("By credit card via Stripe.");
    const unknown = await answerQuestion("Quelle est la couleur du ciel sur Mars?", "fr");
    expect(unknown).toMatchObject({ intent: "unknown", escalate: true, language: "en" });
    expect(unknown.answer).toContain("I don't know");
    const de = await answerQuestion("Verkauft ihr auch Fahrräder mit Elektroantrieb?", "de");
    expect(de.answer).toBe("Das weiß ich nicht, ich leite Ihre Anfrage an unseren Kundenservice weiter.");
    expect(de.escalate).toBe(true);
  });

  it("ohne FAQ in der Sprache gilt der Rueckfall Italienisch", async () => {
    await createFaqEntry({ locale: "it", question: "Quanto costa la spedizione?", answer: "I costi sono indicati nel carrello.", keywords: ["spedizione"] });
    const result = await answerQuestion("Quanto costa la spedizione verso la Germania?", "en");
    expect(result.answer).toBe("I costi sono indicati nel carrello.");
  });

  it("beantwortet die allgemeine Frage nach Versandkosten ohne FAQ aus den aktiven Tarifen, nicht als Bestellabfrage", async () => {
    expect(detectIntents("Quanto costa la spedizione?")).toMatchObject({ shipping: true, generalInfo: true, orderLookup: false });
    // Ohne Tarif: keine erfundenen Werte, sondern Weiterleitung.
    const none = await answerQuestion("Quanto costa la spedizione?", "it");
    expect(none).toMatchObject({ intent: "unknown", escalate: true, needsVerification: false });

    const { createShippingRate } = await import("@/server/checkout");
    await createShippingRate({ name: "Corriere", countries: ["IT", "DE"], priceCents: 590, freeAboveCents: 5000, deliveryDaysMin: 2, deliveryDaysMax: 4 });
    await createShippingRate({ name: "Inattivo", countries: ["FR"], priceCents: 990, active: false });
    const result = await answerQuestion("Quanto costa la spedizione?", "it");
    expect(result.intent).toBe("faq");
    expect(result.needsVerification).toBe(false);
    expect(result.answer).toContain("Corriere");
    expect(result.answer).toContain("2–4");
    expect(result.answer).toContain("IT, DE");
    expect(result.answer).not.toContain("Inattivo");

    // Die eigene Bestellung bleibt eine Bestellabfrage.
    expect((await answerQuestion("Dov'è il mio pacco?", "it")).intent).toBe("verify");
  });

  it("Gruss, Dank und Wunsch nach einem Menschen", async () => {
    expect((await answerQuestion("Ciao!", "it")).intent).toBe("greeting");
    expect((await answerQuestion("Danke", "de")).answer).toContain("Gern geschehen");
    expect(await answerQuestion("Ich will mit einem Mitarbeiter sprechen", "de")).toMatchObject({ intent: "human", escalate: true });
    expect((await answerQuestion("   ", "de")).intent).toBe("empty");
  });
});

describe("Bestell- und Versandstatus nur nach Verifikation", () => {
  it("Gast ohne Token: keine Details, kein Ticket, gleiche Antwort ob Nummer und E-Mail passen oder nicht (kein Orakel)", async () => {
    const order = await createOrder({ email: "kunde@example.com", status: "shipped", deliveredAt: null });
    await addShipment(order.id, { carrier: "GLS", trackingNumber: "ZX123", trackingUrl: "https://gls.example/ZX123" });

    const ask = await answerQuestion("Wo ist meine Bestellung?", "de");
    expect(ask).toMatchObject({ intent: "verify", needsVerification: false, escalate: true, links: [] });
    expect(ask.answer).not.toContain("ZX123");

    // Bestellnummer + passende E-Mail (Feld oder Text) genuegen nicht mehr als Besitznachweis.
    const matching = await answerQuestion(`Wo ist meine Bestellung ${order.number}?`, "de", { orderEmail: "kunde@example.com" });
    const inText = await answerQuestion(`Wo ist meine Bestellung ${order.number}? kunde@example.com`, "de");
    const wrong = await answerQuestion(`Status ${order.number}`, "de", { orderEmail: "fremd@example.com" });
    const unknownNumber = await answerQuestion("Status O-2026-999999 kunde@example.com", "de");
    for (const result of [matching, inText, wrong, unknownNumber]) {
      expect(result).toMatchObject({ intent: "verify", needsVerification: false, links: [], ticketNumber: null });
      expect(result.answer).toBe(ask.answer);
      for (const secret of ["ZX123", "GLS", "versendet", "Zahlung", order.number]) expect(result.answer).not.toContain(secret);
    }

    // Mit dem Zugriffstoken aus der Bestellbestaetigung gibt es die Auskunft.
    const ok = await answerQuestion("Wo ist meine Bestellung?", "de", { orderNumber: order.number, orderAccessToken: order.accessToken });
    expect(ok.intent).toBe("order_status");
    expect(ok.answer).toContain(`Bestellung ${order.number}:`);
    expect(ok.answer).toContain("Status: versendet.");
    expect(ok.answer).toContain("Zahlung: erfolgreich.");
    expect(ok.answer).toContain("GLS");
    expect(ok.answer).toContain("Sendungsnummer: ZX123.");
    expect(ok.links).toEqual([{ label: "Sendung verfolgen", href: "https://gls.example/ZX123", external: true }]);
  });

  it("noch nicht versendet: keine erfundene Lieferzeit; Gast mit Bestell-Token; angemeldet nur eigene Bestellungen", async () => {
    const owner = await createUser();
    const other = await createUser();
    const order = await createOrder({ userId: owner.id, email: owner.email, status: "paid", deliveredAt: null });
    const own = await answerQuestion("Where is my order?", "en", { userId: owner.id });
    expect(own.answer).toContain("Nothing has been shipped yet.");
    expect(own.links).toEqual([{ label: "Open order", href: `/en/account/orders/${order.id}`, external: false }]);

    const foreign = await answerQuestion(`Where is my order ${order.number}?`, "en", { userId: other.id });
    expect(foreign.intent).toBe("verify");
    expect(foreign.answer).not.toContain("paid");
    // Auch angemeldet: fremde Nummer + deren E-Mail ergeben keine Auskunft.
    const foreignWithEmail = await answerQuestion(`Where is my order ${order.number}?`, "en", { userId: other.id, orderEmail: owner.email });
    expect(foreignWithEmail.intent).toBe("verify");
    expect(foreignWithEmail.answer).not.toContain("paid");

    const guest = await answerQuestion("Where is my order?", "en", { orderNumber: order.number, orderAccessToken: order.accessToken });
    expect(guest.intent).toBe("order_status");
    expect(guest.links).toEqual([]);
    const badToken = await answerQuestion("Where is my order?", "en", { orderNumber: order.number, orderAccessToken: "z".repeat(32) });
    expect(badToken.intent).toBe("verify");
  });
});

describe("Retourenanfrage im Chat", () => {
  it("Gast mit Bestellnummer + E-Mail: kein Ticket an der Bestellung", async () => {
    const order = await createOrder({ email: "kunde@example.com" });
    const result = await answerQuestion(`Ich möchte die Bestellung ${order.number} zurücksenden`, "de", { orderEmail: "kunde@example.com" });
    expect(result).toMatchObject({ intent: "verify", ticketNumber: null, escalate: true });
    const db = await getDb();
    expect(await db.select().from(supportTickets)).toHaveLength(0);
  });

  it("nimmt die Anfrage nach Verifikation (Token) als Ticket auf (Bestaetigung an die Bestell-E-Mail) und legt keine Dubletten an", async () => {
    const order = await createOrder({ email: "kunde@example.com" });
    const ask = await answerQuestion("Ich möchte etwas zurücksenden", "de");
    expect(ask).toMatchObject({ intent: "verify", needsVerification: false });

    const access = { orderNumber: order.number, orderAccessToken: order.accessToken };
    const recorded = await answerQuestion(`Ich möchte die Bestellung ${order.number} zurücksenden`, "de", access);
    expect(recorded.intent).toBe("return");
    expect(recorded.ticketNumber).toMatch(/^T-\d{4}-\d{6}$/);
    expect(recorded.answer).toContain("Widerrufsfrist endet am");
    const db = await getDb();
    const tickets = await db.select().from(supportTickets);
    expect(tickets).toHaveLength(1);
    expect(tickets[0]).toMatchObject({ type: "return", channel: "chat", orderId: order.id, email: "kunde@example.com", userId: null });

    const again = await answerQuestion(`Retoure ${order.number}`, "de", access);
    expect(again.ticketNumber).toBe(recorded.ticketNumber);
    expect(await db.select().from(supportTickets)).toHaveLength(1);
  });

  it("unbezahlte Bestellungen: keine Retoure, Weiterleitung angeboten", async () => {
    const order = await createOrder({ email: "kunde@example.com", paid: false });
    const result = await answerQuestion(`reso ordine ${order.number}`, "it", { orderNumber: order.number, orderAccessToken: order.accessToken });
    expect(result).toMatchObject({ intent: "return", escalate: true, ticketNumber: null });
    expect(result.answer).toContain("non è possibile");
  });
});

describe("Eskalation", () => {
  it("legt ein Chat-Ticket an; eine nicht passende Bestellnummer wird nicht verknuepft", async () => {
    const order = await createOrder({ email: "kunde@example.com" });
    const linked = await escalateConversation({
      email: "kunde@example.com",
      message: "Mein Paket ist beschädigt angekommen",
      locale: "de",
      orderNumber: order.number,
      transcript: [
        { role: "customer", text: "Paket kaputt" },
        { role: "assistant", text: "Das weiß ich nicht, ich leite weiter." },
      ],
    });
    expect(linked.answer).toContain(linked.number);
    const db = await getDb();
    const row = (await db.select().from(supportTickets).where(eq(supportTickets.id, linked.ticketId)))[0]!;
    expect(row).toMatchObject({ channel: "chat", orderId: order.id, subject: "Mein Paket ist beschädigt angekommen" });

    const unlinked = await escalateConversation({ email: "jemand@example.com", message: "Frage zu einer Bestellung", locale: "fr", orderNumber: order.number });
    const other = (await db.select().from(supportTickets).where(eq(supportTickets.id, unlinked.ticketId)))[0]!;
    expect(other.orderId).toBeNull();
    expect(unlinked.answer).toContain("Thank you!");
    await expect(escalateConversation({ email: "kein-mail", message: "Hallo", locale: "de" })).rejects.toBeTruthy();
  });
});
