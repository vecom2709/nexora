import "server-only";
import { timingSafeEqual } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { faqEntries, orders, supportTickets } from "@/db/schema";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import type { AssistantModule } from "@/server/contracts";
import { getOrderByAccessToken } from "@/server/orders";
import { buildOrderServiceInfo, createTicket, getReturnEligibilityForVerifiedOrder } from "@/server/service";
import { detectIntents, isSmallTalk } from "./intents";
import { fill, REPLIES, type Replies } from "./replies";
import { assistantLanguage, extractEmail, extractOrderNumber, similarity, type AssistantLanguage } from "./text";

/**
 * Regelbasierter, mehrsprachiger Kundenservice-Assistent ohne externe KI.
 * - beantwortet Fragen aus faq_entries (Wort-/Schluesselwortabgleich),
 * - nennt Bestell- und Versandstatus nur nach Verifikation (angemeldet oder Bestellnummer + Zugriffstoken;
 *   Bestellnummer + E-Mail genuegen nicht),
 * - nimmt Retourenanfragen als Ticket auf,
 * - eskaliert alles Unklare ("Das weiss ich nicht, ich leite weiter") - nie erfundene Angaben.
 */

/** Ab diesem Wert gilt ein FAQ-Treffer als sichere Antwort. */
export const ANSWER_THRESHOLD = 0.45;
/** Ab diesem Wert werden Eintraege als Vorschlaege genannt. */
export const SUGGEST_THRESHOLD = 0.22;
const MAX_QUESTION = 1000;

export type AssistantIntent = "faq" | "order_status" | "return" | "greeting" | "human" | "verify" | "unknown" | "empty";

export type AssistantContext = {
  userId?: string | null;
  orderNumber?: string | null;
  orderAccessToken?: string | null;
  /** E-Mail-Adresse der Bestellung (Verifikation fuer Gaeste, zusammen mit der Bestellnummer). */
  orderEmail?: string | null;
};

export type AssistantLink = { label: string; href: string; external: boolean };

export type AssistantAnswer = {
  answer: string;
  sources: { faqId: string; question: string }[];
  escalate: boolean;
  intent: AssistantIntent;
  language: AssistantLanguage;
  /**
   * Frueher: Abfrage von Bestellnummer + E-Mail. Diese genuegen nicht als Besitznachweis, daher derzeit immer
   * false; Gaeste werden auf Anmeldung bzw. den Link aus der Bestellbestaetigung verwiesen.
   */
  needsVerification: boolean;
  links: AssistantLink[];
  /** Nummer eines angelegten bzw. vorhandenen Tickets (Retourenanfrage). */
  ticketNumber: string | null;
};

type OrderRow = typeof orders.$inferSelect;

function hashEqualText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

function formatDate(date: Date, language: AssistantLanguage): string {
  return new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone: "Europe/Rome" }).format(date);
}

/* ------------------------------------------------------------------ */
/* FAQ-Suche                                                           */
/* ------------------------------------------------------------------ */

export type FaqMatch = { id: string; question: string; answer: string; score: number };

/** Aktive FAQ-Eintraege der Sprache; gibt es fuer die Sprache keine, gilt der Rueckfall Italienisch. */
export async function searchFaq(question: string, language: AssistantLanguage, limit = 3): Promise<FaqMatch[]> {
  const db = await getDb();
  let entries = await db.select().from(faqEntries).where(and(eq(faqEntries.locale, language), eq(faqEntries.active, true)));
  if (entries.length === 0 && language !== "it") {
    entries = await db.select().from(faqEntries).where(and(eq(faqEntries.locale, "it"), eq(faqEntries.active, true)));
  }
  return entries
    .map((entry) => ({ id: entry.id, question: entry.question, answer: entry.answer, score: similarity(question, entry) }))
    .filter((match) => match.score >= SUGGEST_THRESHOLD)
    .sort((a, b) => b.score - a.score || a.question.localeCompare(b.question))
    .slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* Verifikation                                                        */
/* ------------------------------------------------------------------ */

type Verification = { kind: "verified"; order: OrderRow; ownedByUser: boolean } | { kind: "missing" } | { kind: "not_found" };

/**
 * Besitzpruefung einer Bestellung.
 * - angemeldet: eigene Bestellung,
 * - Gast: nur Bestellnummer + geheimer Zugriffstoken (Link aus der Bestellbestaetigung).
 * Bestellnummer + E-Mail sind KEIN Besitznachweis (Nummer steht auf Lieferscheinen, E-Mail ist oft bekannt):
 * Das zaehlt nur mit allowEmail, und das nutzt allein die Eskalation, um ein Ticket zu verknuepfen - dabei
 * wird nichts ueber die Bestellung ausgegeben und die Antworten gehen an genau diese E-Mail-Adresse.
 */
async function verifyOrder(context: AssistantContext, orderNumber: string | null, email: string | null, allowEmail = false): Promise<Verification> {
  const db = await getDb();
  const userId = context.userId && z.uuid().safeParse(context.userId).success ? context.userId : null;

  if (orderNumber) {
    const order = (await db.select().from(orders).where(eq(orders.number, orderNumber.toUpperCase())).limit(1))[0];
    if (userId && order?.userId === userId) return { kind: "verified", order, ownedByUser: true };
    if (context.orderAccessToken) {
      const view = await getOrderByAccessToken(orderNumber, context.orderAccessToken);
      if (view && order && view.id === order.id) return { kind: "verified", order, ownedByUser: false };
      return { kind: "not_found" };
    }
    if (email && allowEmail) {
      const matches = hashEqualText((order?.email ?? "").trim().toLowerCase(), email.trim().toLowerCase());
      if (order && matches) return { kind: "verified", order, ownedByUser: userId !== null && order.userId === userId };
      return { kind: "not_found" };
    }
    // Angemeldet, aber fremde Nummer: wie "nicht gefunden" (keine Auskunft ueber fremde Bestellungen).
    // Gast ohne Token: dieselbe neutrale Antwort, egal ob Nummer und E-Mail zusammenpassen (kein Orakel).
    return userId ? { kind: "not_found" } : { kind: "missing" };
  }
  if (userId) {
    const latest = (await db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.createdAt)).limit(1))[0];
    if (latest) return { kind: "verified", order: latest, ownedByUser: true };
    return { kind: "not_found" };
  }
  return { kind: "missing" };
}

/* ------------------------------------------------------------------ */
/* Antworten                                                           */
/* ------------------------------------------------------------------ */

function base(language: AssistantLanguage): Omit<AssistantAnswer, "answer"> {
  return { sources: [], escalate: false, intent: "unknown", language, needsVerification: false, links: [], ticketNumber: null };
}

function safeExternal(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

async function orderStatusAnswer(order: OrderRow, ownedByUser: boolean, locale: Locale, r: Replies, language: AssistantLanguage): Promise<AssistantAnswer> {
  const info = await buildOrderServiceInfo(order);
  const lines: string[] = [fill(r.orderIntro, { number: order.number }), fill(r.orderStatusLine, { status: r.orderStatus[order.status] ?? order.status })];
  lines.push(info.payment ? fill(r.paymentLine, { status: r.paymentStatus[info.payment.status] ?? info.payment.status }) : r.paymentNone);
  for (const refund of info.refunds) {
    lines.push(fill(r.refundLine, { amount: formatMoney(refund.amountCents, locale), status: r.refundStatus[refund.status] ?? refund.status }));
  }
  const links: AssistantLink[] = [];
  if (info.shipments.length === 0) {
    lines.push(r.notShipped);
  } else {
    for (const shipment of info.shipments) {
      lines.push(fill(r.shipmentLine, { date: formatDate(shipment.shippedAt, language), carrier: shipment.carrier ?? r.shipmentCarrierUnknown }));
      if (shipment.deliveredAt) lines.push(fill(r.shipmentDelivered, { date: formatDate(shipment.deliveredAt, language) }));
      lines.push(shipment.trackingNumber ? fill(r.trackingNumber, { tracking: shipment.trackingNumber }) : r.trackingNone);
      const url = safeExternal(shipment.trackingUrl);
      if (url) links.push({ label: r.linkTrack, href: url, external: true });
    }
  }
  if (ownedByUser) links.push({ label: r.linkOrder, href: `/${locale}/account/orders/${order.id}`, external: false });
  return { ...base(language), answer: lines.join("\n"), intent: "order_status", links };
}

async function returnAnswer(question: string, order: OrderRow, ownedByUser: boolean, context: AssistantContext, locale: Locale, r: Replies, language: AssistantLanguage): Promise<AssistantAnswer> {
  const eligibility = await getReturnEligibilityForVerifiedOrder(order.id);
  if (!eligibility || eligibility.blockers.length > 0) {
    return {
      ...base(language),
      answer: fill(r.returnNotPossible, { order: order.number, status: r.orderStatus[order.status] ?? order.status }),
      intent: "return",
      escalate: true,
    };
  }
  const db = await getDb();
  const existing = (
    await db
      .select({ number: supportTickets.number })
      .from(supportTickets)
      .where(and(eq(supportTickets.orderId, order.id), eq(supportTickets.type, "return"), inArray(supportTickets.status, ["open", "waiting_staff", "waiting_customer"])))
      .orderBy(desc(supportTickets.createdAt))
      .limit(1)
  )[0];
  const links: AssistantLink[] = [];
  if (ownedByUser) links.push({ label: r.linkReturnForm, href: `/${locale}/account/returns/new?order=${order.id}`, external: false });
  if (existing) {
    return { ...base(language), answer: fill(r.returnExisting, { order: order.number, ticket: existing.number }), intent: "return", links, ticketNumber: existing.number };
  }

  const deadline = eligibility.withdrawalDeadline
    ? eligibility.withdrawalOpen
      ? fill(r.returnDeadline, { date: formatDate(eligibility.withdrawalDeadline, language) })
      : fill(r.returnDeadlineExpired, { date: formatDate(eligibility.withdrawalDeadline, language) })
    : fill(r.returnDeadlineStarts, { days: eligibility.withdrawalDays });
  const created = await createTicket({
    // Bestaetigung geht immer an die E-Mail der Bestellung - nie an eine im Chat genannte andere Adresse.
    email: order.email,
    userId: ownedByUser && context.userId ? context.userId : null,
    orderId: order.id,
    type: "return",
    subject: fill(r.returnSubject, { order: order.number }),
    body: question.slice(0, MAX_QUESTION),
    locale,
    channel: "chat",
  });
  const parts = [fill(r.returnRecorded, { order: order.number, ticket: created.number }), deadline];
  if (ownedByUser) parts.push(r.returnAccountHint);
  return { ...base(language), answer: parts.join(" "), intent: "return", links, ticketNumber: created.number };
}

/**
 * Vollstaendige Antwort fuer das Chat-Widget. Seiteneffekt: eine verifizierte Retourenanfrage legt ein
 * Ticket an (Aufrufer begrenzt die Rate).
 */
/** Antwort aus den aktiven Versandtarifen (echte Daten, keine erfundenen Werte). null, wenn kein Tarif aktiv ist. */
async function shippingInfoAnswer(locale: Locale, r: Replies, language: AssistantLanguage): Promise<AssistantAnswer | null> {
  const { listShippingRates } = await import("@/server/checkout/admin");
  const rates = (await listShippingRates()).filter((rate) => rate.active);
  if (rates.length === 0) return null;
  const lines = [r.shippingRatesIntro];
  for (const rate of rates.slice(0, 6)) {
    const days = rate.deliveryDaysMin === rate.deliveryDaysMax ? String(rate.deliveryDaysMin) : `${rate.deliveryDaysMin}–${rate.deliveryDaysMax}`;
    let line = fill(r.shippingRateLine, { name: rate.name, price: formatMoney(rate.priceCents, locale), days, countries: rate.countries.join(", ") });
    if (rate.freeAboveCents !== null) line += ` ${fill(r.shippingFreeAbove, { amount: formatMoney(rate.freeAboveCents, locale) })}`;
    lines.push(line);
  }
  lines.push(r.shippingRatesCheckout);
  return { ...base(language), answer: lines.join("\n"), intent: "faq" };
}

export async function answerQuestion(rawQuestion: string, locale: Locale, context: AssistantContext = {}): Promise<AssistantAnswer> {
  const language = assistantLanguage(locale);
  const shopLocale: Locale = (SUPPORTED_LOCALES as readonly string[]).includes(locale) ? locale : "it";
  const r = REPLIES[language];
  const question = rawQuestion.trim().slice(0, MAX_QUESTION);
  if (question.length === 0) return { ...base(language), answer: r.empty, intent: "empty" };

  const intents = detectIntents(question);
  const orderNumber = (context.orderNumber && extractOrderNumber(context.orderNumber)) || extractOrderNumber(question);
  const email = context.orderEmail?.trim().toLowerCase() || extractEmail(question);
  const faq = await searchFaq(question, language);
  const best = faq[0];
  const confidentFaq = best !== undefined && best.score >= ANSWER_THRESHOLD;

  // "Quanto costa la spedizione?" ist eine allgemeine Frage, keine Abfrage einer eigenen Bestellung.
  const generalQuestion = intents.generalInfo && !intents.orderLookup && orderNumber === null;
  const wantsOrder = orderNumber !== null || intents.orderLookup || ((intents.orderStatus || intents.shipping) && !confidentFaq && !generalQuestion);
  const wantsReturn = intents.returnRequest && (orderNumber !== null || intents.orderLookup || !confidentFaq);

  if (wantsReturn || wantsOrder) {
    const verification = await verifyOrder(context, orderNumber, email);
    if (verification.kind === "missing") {
      // Gaeste: Hinweis auf Anmeldung bzw. den Link aus der Bestellbestaetigung und Weiterleitung anbieten.
      // Keine Abfrage von Bestellnummer + E-Mail mehr: die genuegt nicht als Nachweis (needsVerification false).
      return { ...base(language), answer: wantsReturn ? r.needVerificationReturn : r.needVerification, intent: "verify", escalate: true };
    }
    if (verification.kind === "not_found") {
      return { ...base(language), answer: r.orderNotFound, intent: "verify", needsVerification: true };
    }
    return wantsReturn
      ? returnAnswer(question, verification.order, verification.ownedByUser, context, shopLocale, r, language)
      : orderStatusAnswer(verification.order, verification.ownedByUser, shopLocale, r, language);
  }

  if (intents.human) return { ...base(language), answer: r.human, intent: "human", escalate: true };

  if (confidentFaq && best) {
    return { ...base(language), answer: best.answer, intent: "faq", sources: [{ faqId: best.id, question: best.question }] };
  }

  if (intents.shipping && generalQuestion) {
    const shipping = await shippingInfoAnswer(shopLocale, r, language);
    if (shipping) return shipping;
  }

  if (isSmallTalk(question, intents)) {
    return { ...base(language), answer: intents.thanks ? r.thanks : r.greeting, intent: "greeting" };
  }

  if (faq.length > 0) {
    return { ...base(language), answer: r.unsure, intent: "unknown", escalate: true, sources: faq.map((m) => ({ faqId: m.id, question: m.question })) };
  }
  return { ...base(language), answer: r.unknown, intent: "unknown", escalate: true };
}

/** Vertragsfunktion (AssistantModule.answer). */
export const answer: AssistantModule["answer"] = async (question, locale, context) => {
  const result = await answerQuestion(question, locale, context ?? {});
  return { answer: result.answer, sources: result.sources, escalate: result.escalate };
};

/* ------------------------------------------------------------------ */
/* Eskalation als Ticket                                               */
/* ------------------------------------------------------------------ */

const escalateSchema = z.object({
  email: z.string().trim().toLowerCase().max(320).pipe(z.email()),
  message: z.string().trim().min(3).max(3000),
  locale: z.enum(SUPPORTED_LOCALES),
  userId: z.uuid().nullish(),
  orderNumber: z.string().trim().max(40).nullish(),
  /** Bisheriger Chatverlauf (nur Text), wird dem Ticket als Kontext angehaengt. */
  transcript: z
    .array(z.object({ role: z.enum(["customer", "assistant"]), text: z.string().max(2000) }))
    .max(20)
    .default([]),
});

export type EscalationInput = z.input<typeof escalateSchema>;

/**
 * Leitet ein Chatgespraech als Ticket (Kanal chat) an den Kundenservice weiter. Eine Bestellnummer wird nur
 * verknuepft, wenn sie zur E-Mail bzw. zum Konto passt; sonst steht sie als unbestaetigter Hinweis im Text.
 */
export async function escalateConversation(raw: EscalationInput): Promise<{ ticketId: string; number: string; answer: string }> {
  const input = escalateSchema.parse(raw);
  const language = assistantLanguage(input.locale);
  const r = REPLIES[language];
  const normalizedNumber = input.orderNumber ? extractOrderNumber(input.orderNumber) : null;
  let orderId: string | null = null;
  if (normalizedNumber) {
    // Nur Verknuepfung, keine Auskunft: die Antworten gehen an input.email, die zur Bestellung passen muss.
    const verification = await verifyOrder({ userId: input.userId ?? null }, normalizedNumber, input.email, true);
    if (verification.kind === "verified") orderId = verification.order.id;
  }
  const transcript = input.transcript.map((entry) => `${entry.role === "customer" ? ">" : "#"} ${entry.text.trim()}`).join("\n");
  const unverified = normalizedNumber && !orderId ? `\n\n[${normalizedNumber}]` : "";
  const body = `${input.message}${unverified}${transcript ? `\n\n---\n${transcript}` : ""}`.slice(0, 5000);
  const firstLine = input.message.split(/\r?\n/)[0] ?? input.message;
  const subject = firstLine.length > 120 ? `${firstLine.slice(0, 117)}...` : firstLine.length >= 3 ? firstLine : "Chat";
  const created = await createTicket({
    email: input.email,
    userId: input.userId ?? null,
    orderId,
    type: "question",
    subject: subject.length >= 3 ? subject : "Chat",
    body,
    locale: input.locale,
    channel: "chat",
  });
  return { ticketId: created.ticketId, number: created.number, answer: fill(r.escalated, { ticket: created.number }) };
}

export {
  FAQ_LOCALES,
  createFaqEntry,
  deleteFaqEntry,
  getFaqEntry,
  listFaqEntries,
  parseKeywordList,
  setFaqEntryActive,
  updateFaqEntry,
  type FaqEntry,
  type FaqInput,
  type FaqLocale,
} from "./faq";
export { assistantLanguage, similarity, type AssistantLanguage } from "./text";

const _contract: AssistantModule = { answer };
void _contract;
