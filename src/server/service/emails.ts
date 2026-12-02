import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { orderItems, orders, returnRequestItems, returnRequests, supportTickets, ticketMessages } from "@/db/schema";
import { countryName, isLocale, SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import { DomainError, type EmailTemplate } from "@/server/contracts";
import { enqueueJob } from "@/server/jobs";
import { EMAIL_TEMPLATES } from "@/server/jobs/payloads";
import type { ShopSettings } from "@/server/settings";
import { fill, SERVICE_EMAIL_TEXTS } from "./email-texts";

/**
 * Benachrichtigungs-Mails des Kundenservice.
 *
 * Versand ueber den Job "email.send" mit dem Template SERVICE_EMAIL_TEMPLATE. Das Template rendert
 * renderServiceNotification() aus diesem Modul; das E-Mail-Modul muss es dafuer in seiner Template-Tabelle
 * eintragen (Anforderung an die Architektur, siehe Uebergabe). Solange das Template nicht registriert ist,
 * wird nichts eingereiht (queueServiceEmail liefert "unavailable") - es wird nie ein Job erzeugt, der
 * garantiert scheitert.
 */
export const SERVICE_EMAIL_TEMPLATE = "service_notification";

export const SERVICE_EMAIL_KINDS = [
  "ticket_received",
  "ticket_reply",
  "ticket_resolved",
  "return_received",
  "return_approved",
  "return_rejected",
  "return_refunded",
] as const;
export type ServiceEmailKind = (typeof SERVICE_EMAIL_KINDS)[number];

const dataSchema = z.object({
  kind: z.enum(SERVICE_EMAIL_KINDS),
  ticketId: z.uuid().optional(),
  returnRequestId: z.uuid().optional(),
  /** Nur fuer ticket_received an Gaeste: Klartext-Token fuer den Zugangslink (DB speichert nur den Hash). */
  accessToken: z.string().min(16).max(256).optional(),
  amountCents: z.number().int().min(0).optional(),
});
export type ServiceEmailData = z.infer<typeof dataSchema>;

/** Strukturgleich mit den Bloecken des E-Mail-Layouts (src/server/email/layout.ts). */
export type ServiceEmailBlock =
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "note"; text: string }
  | { kind: "button"; label: string; url: string }
  | { kind: "table"; header: string[]; rows: string[][]; numeric?: number[] }
  | { kind: "pairs"; rows: { label: string; value: string; strong?: boolean }[] }
  | { kind: "lines"; title: string; lines: string[] };

export type RenderedServiceEmail = {
  locale: Locale;
  subject: string;
  preheader: string;
  blocks: ServiceEmailBlock[];
  attachments: never[];
};

export type ServiceEmailContext = { locale: Locale; settings: ShopSettings; appUrl: string };

function safeUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function base(appUrl: string): string {
  return appUrl.replace(/\/+$/, "");
}

/** Link zur Kundenansicht eines Tickets: Konto (angemeldet) oder Gastzugang mit Nummer + Token. */
export function ticketLink(appUrl: string, locale: Locale, ticket: { id: string; number: string; userId: string | null }, accessToken?: string): string | null {
  if (ticket.userId) return safeUrl(`${base(appUrl)}/${locale}/account/support/${encodeURIComponent(ticket.id)}`);
  if (!accessToken) return null;
  return safeUrl(`${base(appUrl)}/${locale}/support/ticket?number=${encodeURIComponent(ticket.number)}&token=${encodeURIComponent(accessToken)}`);
}

function excerpt(text: string, max = 1500): string {
  const clean = text.trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

async function renderTicket(data: ServiceEmailData, ctx: ServiceEmailContext): Promise<RenderedServiceEmail> {
  if (!data.ticketId) throw new DomainError("validation", "ticketId fehlt");
  const db = await getDb();
  const ticket = (await db.select().from(supportTickets).where(eq(supportTickets.id, data.ticketId)).limit(1))[0];
  if (!ticket) throw new DomainError("ticket_not_found", `Ticket ${data.ticketId} nicht gefunden`);
  const locale: Locale = isLocale(ticket.locale) ? ticket.locale : ctx.locale;
  const t = SERVICE_EMAIL_TEXTS[locale];
  const values = { number: ticket.number };
  const order = ticket.orderId ? (await db.select({ number: orders.number }).from(orders).where(eq(orders.id, ticket.orderId)).limit(1))[0] : undefined;
  const pairs = [{ label: t.subjectLabel, value: ticket.subject }];
  if (order) pairs.push({ label: t.orderLabel, value: order.number });

  const blocks: ServiceEmailBlock[] = [];
  let subject: string;
  if (data.kind === "ticket_received") {
    subject = fill(t.ticketReceivedSubject, values);
    blocks.push({ kind: "heading", text: t.ticketReceivedHeading }, { kind: "paragraph", text: fill(t.ticketReceivedIntro, values) });
    // Gast-Tickets kann jeder ohne Anmeldung fuer eine beliebige Adresse anlegen: den frei eingegebenen Betreff
    // nicht an diese Adresse zurueckspiegeln (sonst Versand fremder Texte/Phishing ueber die Shop-Domain).
    // Die Bestellnummer erscheint nur, wenn die Bestellung zur angegebenen E-Mail gehoert (createTicket).
    const receivedPairs = ticket.userId ? pairs : order ? [{ label: t.orderLabel, value: order.number }] : [];
    if (receivedPairs.length > 0) blocks.push({ kind: "pairs", rows: receivedPairs });
    const link = ticketLink(ctx.appUrl, locale, ticket, data.accessToken);
    if (link) {
      blocks.push({ kind: "button", label: t.openTicket, url: link });
      if (!ticket.userId) blocks.push({ kind: "note", text: t.ticketGuestLinkHint });
    }
  } else if (data.kind === "ticket_reply") {
    subject = fill(t.ticketReplySubject, values);
    blocks.push({ kind: "heading", text: t.ticketReplyHeading }, { kind: "paragraph", text: fill(t.ticketReplyIntro, values) });
    const messages = await db
      .select({ body: ticketMessages.body, authorType: ticketMessages.authorType, internal: ticketMessages.internal })
      .from(ticketMessages)
      .where(eq(ticketMessages.ticketId, ticket.id))
      .orderBy(asc(ticketMessages.createdAt));
    const lastReply = messages.filter((m) => m.authorType === "staff" && !m.internal).at(-1);
    if (lastReply) blocks.push({ kind: "lines", title: t.staffNoteTitle, lines: excerpt(lastReply.body).split(/\r?\n/) });
    blocks.push({ kind: "pairs", rows: pairs });
    const link = ticketLink(ctx.appUrl, locale, ticket);
    if (link) blocks.push({ kind: "button", label: t.openTicket, url: link });
    else blocks.push({ kind: "note", text: t.ticketGuestReplyHint });
  } else {
    subject = fill(t.ticketResolvedSubject, values);
    blocks.push({ kind: "heading", text: t.ticketResolvedHeading }, { kind: "paragraph", text: fill(t.ticketResolvedIntro, values) }, { kind: "pairs", rows: pairs });
    const link = ticketLink(ctx.appUrl, locale, ticket);
    if (link) blocks.push({ kind: "button", label: t.openTicket, url: link });
    else blocks.push({ kind: "note", text: t.ticketGuestReplyHint });
  }
  return { locale, subject, preheader: subject, blocks, attachments: [] };
}

function returnAddressLines(settings: ShopSettings, locale: Locale): string[] | null {
  const { company } = settings;
  const address = company.address;
  if (!address.line1.trim() || !address.city.trim() || !address.postalCode.trim()) return null;
  const cityLine = `${address.postalCode} ${address.city}${address.province ? ` (${address.province})` : ""}`;
  return [company.legalName || settings.shop.name, address.line1, cityLine, countryName(address.country, locale)].filter((line) => line.trim() !== "");
}

async function renderReturn(data: ServiceEmailData, ctx: ServiceEmailContext): Promise<RenderedServiceEmail> {
  if (!data.returnRequestId) throw new DomainError("validation", "returnRequestId fehlt");
  const db = await getDb();
  const request = (await db.select().from(returnRequests).where(eq(returnRequests.id, data.returnRequestId)).limit(1))[0];
  if (!request) throw new DomainError("return_request_not_found", `Retoure ${data.returnRequestId} nicht gefunden`);
  const order = (await db.select().from(orders).where(eq(orders.id, request.orderId)).limit(1))[0];
  if (!order) throw new DomainError("order_not_found", `Bestellung ${request.orderId} nicht gefunden`);
  const locale: Locale = isLocale(order.locale) ? order.locale : ctx.locale;
  const t = SERVICE_EMAIL_TEXTS[locale];
  const values = { number: request.number, order: order.number };

  const items = await db
    .select({ quantity: returnRequestItems.quantity, name: orderItems.name, variantTitle: orderItems.variantTitle, orderItemId: orderItems.id })
    .from(returnRequestItems)
    .innerJoin(orderItems, eq(orderItems.id, returnRequestItems.orderItemId))
    .where(inArray(returnRequestItems.returnRequestId, [request.id]))
    .orderBy(asc(orderItems.position));
  const itemTable: ServiceEmailBlock = {
    kind: "table",
    header: [t.item, t.quantity],
    rows: items.map((i) => [i.variantTitle && i.variantTitle !== "Standard" ? `${i.name} (${i.variantTitle})` : i.name, String(i.quantity)]),
    numeric: [1],
  };
  const accountLink = order.userId ? safeUrl(`${base(ctx.appUrl)}/${locale}/account/returns`) : null;

  const blocks: ServiceEmailBlock[] = [];
  let subject: string;
  switch (data.kind) {
    case "return_received":
      subject = fill(t.returnReceivedSubject, values);
      blocks.push({ kind: "heading", text: t.returnReceivedHeading }, { kind: "paragraph", text: fill(t.returnReceivedIntro, values) }, itemTable);
      break;
    case "return_approved": {
      subject = fill(t.returnApprovedSubject, values);
      blocks.push({ kind: "heading", text: t.returnApprovedHeading }, { kind: "paragraph", text: fill(t.returnApprovedIntro, values) }, itemTable);
      const address = returnAddressLines(ctx.settings, locale);
      if (address) blocks.push({ kind: "lines", title: t.returnAddressTitle, lines: address });
      else blocks.push({ kind: "note", text: t.returnAddressMissing });
      const label = request.labelUrl ? safeUrl(request.labelUrl) : null;
      if (label) blocks.push({ kind: "button", label: t.returnLabel, url: label });
      blocks.push({ kind: "paragraph", text: fill(t.returnInstructions, values) });
      if (request.staffNote) blocks.push({ kind: "lines", title: t.staffNoteTitle, lines: excerpt(request.staffNote).split(/\r?\n/) });
      break;
    }
    case "return_rejected":
      subject = fill(t.returnRejectedSubject, values);
      blocks.push({ kind: "heading", text: t.returnRejectedHeading }, { kind: "paragraph", text: fill(t.returnRejectedIntro, values) });
      if (request.staffNote) blocks.push({ kind: "lines", title: t.staffNoteTitle, lines: excerpt(request.staffNote).split(/\r?\n/) });
      break;
    default: {
      subject = fill(t.returnRefundedSubject, values);
      const amount = data.amountCents !== undefined ? formatMoney(data.amountCents, locale) : null;
      blocks.push({ kind: "heading", text: t.returnRefundedHeading });
      // Ohne Betrag kein erfundener Wert: dann nur die Bestaetigung ohne Summe.
      blocks.push({ kind: "paragraph", text: amount ? fill(t.returnRefundedIntro, { ...values, amount }) : fill(t.returnReceivedIntro, values) });
      blocks.push(itemTable);
    }
  }
  if (accountLink) blocks.push({ kind: "button", label: t.viewAccount, url: accountLink });
  return { locale, subject, preheader: subject, blocks, attachments: [] };
}

/**
 * Renderer fuer das E-Mail-Modul (Template SERVICE_EMAIL_TEMPLATE). Signatur passt zu den Renderern in
 * src/server/email/templates.ts: (data, { locale, settings, appUrl }) => RenderedTemplate.
 */
export async function renderServiceNotification(data: Record<string, unknown>, ctx: ServiceEmailContext): Promise<RenderedServiceEmail> {
  const parsed = dataSchema.safeParse(data);
  if (!parsed.success) throw new DomainError("validation", `Ungueltige Daten fuer ${SERVICE_EMAIL_TEMPLATE}: ${parsed.error.message}`);
  return parsed.data.kind.startsWith("ticket_") ? renderTicket(parsed.data, ctx) : renderReturn(parsed.data, ctx);
}

/** true, sobald das E-Mail-Modul das Template kennt (sonst wuerde der Job garantiert scheitern). */
export function serviceEmailAvailable(): boolean {
  return (EMAIL_TEMPLATES as readonly string[]).includes(SERVICE_EMAIL_TEMPLATE);
}

/**
 * Reiht eine Kundenservice-Mail ein (Outbox: mit tx nimmt der Job an der Transaktion teil).
 * Ergebnis "unavailable", solange das Template nicht registriert ist; dann wird nur protokolliert
 * (ohne Empfaenger-Token).
 */
export async function queueServiceEmail(
  input: { to: string; locale: string; data: ServiceEmailData; entity: "support_ticket" | "return_request"; entityId: string; dedupeKey?: string },
  tx?: DbOrTx,
): Promise<"queued" | "unavailable"> {
  const locale: Locale = (SUPPORTED_LOCALES as readonly string[]).includes(input.locale) ? (input.locale as Locale) : "it";
  if (!serviceEmailAvailable()) {
    console.info(JSON.stringify({ ts: new Date().toISOString(), level: "info", msg: "service_email_template_missing", kind: input.data.kind, entity: input.entity, entityId: input.entityId }));
    return "unavailable";
  }
  await enqueueJob(
    "email.send",
    { to: input.to, template: SERVICE_EMAIL_TEMPLATE as EmailTemplate, locale, data: input.data, entity: input.entity, entityId: input.entityId },
    { tx, dedupeKey: input.dedupeKey },
  );
  return "queued";
}
