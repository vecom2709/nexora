"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { getCurrentUser, requireUser } from "@/server/auth";
import { writeAudit } from "@/server/auth/audit";
import { DomainError } from "@/server/contracts";
import { submitReview } from "@/server/reviews";
import {
  addCustomerReply,
  createReturnRequest,
  createTicket,
  findOrderIdByNumberAndEmail,
  RETURN_REASONS,
  TICKET_TYPES,
} from "@/server/service";
import { removeFromWishlist } from "@/server/wishlist";
import { field, formLocale, limitByIp, limitByUser } from "../account/guard";
import { emailField } from "../account/validation";
import type { ValidationKey } from "../account/validation-keys";

/**
 * Server Actions des Kundenservice im Shop (Konto und Gaeste). Jede Action: Rate-Limit, zod-Pruefung,
 * Besitzpruefung im Modul (Konto bzw. Zugriffstoken), Audit-Eintrag. Feldfehler sind Schluessel aus
 * VALIDATION_KEYS (Uebersetzung im Namensraum "auth").
 */

type FormState<T = null> = ActionResult<T> | null;
const key = (value: ValidationKey): ValidationKey => value;
const ACCOUNT_LAYOUT = "/[locale]/account";

const subjectField = z.string().trim().min(3, key("required")).max(200, key("too_long"));
const messageField = z.string().trim().min(1, key("required")).max(5000, key("too_long"));
const optionalUuid = z.union([z.literal(""), z.uuid(key("invalid"))]).transform((value) => (value === "" ? null : value));

function auditIp(ip: string): string | null {
  return ip === "unknown" ? null : ip;
}

/* ------------------------------------------------------------------ */
/* Tickets (Konto)                                                     */
/* ------------------------------------------------------------------ */

const accountTicketSchema = z.object({
  type: z.enum(TICKET_TYPES, key("invalid")),
  orderId: optionalUuid,
  subject: subjectField,
  message: messageField,
});

export async function createAccountTicketAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  const locale = formLocale(formData);
  return runAction(async () => {
    const user = await requireUser();
    const ip = await limitByIp("ticket-create", 20, 60 * 60);
    await limitByUser("ticket-create", user.id, 10, 60 * 60);
    const input = accountTicketSchema.parse({
      type: field(formData, "type"),
      orderId: field(formData, "orderId"),
      subject: field(formData, "subject"),
      message: field(formData, "message"),
    });
    const created = await createTicket({
      email: user.email,
      userId: user.id,
      orderId: input.orderId,
      type: input.type,
      subject: input.subject,
      body: input.message,
      locale,
      channel: "web",
    });
    await writeAudit({ action: "service.ticket_created", entity: "support_ticket", entityId: created.ticketId, data: { number: created.number, type: input.type }, actorId: user.id, actorEmail: user.email, ip: auditIp(ip) });
    revalidatePath(ACCOUNT_LAYOUT, "layout");
    redirect(`/${locale}/account/support/${created.ticketId}?created=1`);
  });
}

const replySchema = z.object({ ticketId: z.uuid(key("invalid")), message: messageField });

export async function replyAccountTicketAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    const ip = await limitByIp("ticket-reply", 60, 60 * 60);
    await limitByUser("ticket-reply", user.id, 30, 60 * 60);
    const input = replySchema.parse({ ticketId: field(formData, "ticketId"), message: field(formData, "message") });
    const { messageId } = await addCustomerReply({ ticketId: input.ticketId, userId: user.id }, input.message);
    await writeAudit({ action: "service.ticket_customer_reply", entity: "support_ticket", entityId: input.ticketId, data: { messageId }, actorId: user.id, actorEmail: user.email, ip: auditIp(ip) });
    revalidatePath(ACCOUNT_LAYOUT, "layout");
    return null;
  });
}

/* ------------------------------------------------------------------ */
/* Tickets (Gaeste)                                                    */
/* ------------------------------------------------------------------ */

const guestTicketSchema = z.object({
  email: emailField,
  orderNumber: z.string().trim().max(40, key("too_long")),
  type: z.enum(TICKET_TYPES, key("invalid")),
  subject: subjectField,
  message: messageField,
});

/**
 * Gast-Anfrage. Der Zugangslink (Nummer + Token) geht ausschliesslich per Eingangsbestaetigung an die
 * angegebene Adresse - nie an den Absender des Formulars, sonst koennte jeder mit fremder E-Mail und
 * Bestellnummer die Antworten des Kundenservice zu einer fremden Bestellung mitlesen. Passt die Bestellnummer
 * nicht zur E-Mail, wird das Ticket ohne Bestellbezug angelegt (kein Feldfehler, der die Zuordnung verraet).
 */
export async function createGuestTicketAction(_previous: FormState<{ number: string }>, formData: FormData): Promise<ActionResult<{ number: string }>> {
  const locale = formLocale(formData);
  return runAction(async () => {
    // Unsichtbares Feld gegen einfache Bots.
    if (field(formData, "website") !== "") throw new DomainError("validation", "Formular ungueltig");
    const ip = await limitByIp("guest-ticket", 5, 60 * 60);
    const input = guestTicketSchema.parse({
      email: field(formData, "email"),
      orderNumber: field(formData, "orderNumber"),
      type: field(formData, "type"),
      subject: field(formData, "subject"),
      message: field(formData, "message"),
    });
    const current = await getCurrentUser();
    const orderId = input.orderNumber !== "" ? await findOrderIdByNumberAndEmail(input.orderNumber, input.email) : null;
    const created = await createTicket({ email: input.email, orderId, type: input.type, subject: input.subject, body: input.message, locale, channel: "web" });
    await writeAudit({
      action: "service.ticket_created",
      entity: "support_ticket",
      entityId: created.ticketId,
      data: { number: created.number, type: input.type, guest: true, orderLinked: orderId !== null },
      actorId: current?.id ?? null,
      actorEmail: current?.email ?? null,
      ip: auditIp(ip),
    });
    // Nur die Ticketnummer zurueck; created.accessToken bleibt bewusst ungenutzt (steht nur in der Mail).
    return { number: created.number };
  });
}

const guestReplySchema = z.object({
  number: z.string().trim().min(1).max(40),
  token: z.string().min(16).max(256),
  message: messageField,
});

export async function replyGuestTicketAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const ip = await limitByIp("guest-ticket-reply", 30, 60 * 60);
    const input = guestReplySchema.parse({ number: field(formData, "number"), token: field(formData, "token"), message: field(formData, "message") });
    const { ticketId, messageId } = await addCustomerReply({ number: input.number, accessToken: input.token }, input.message);
    await writeAudit({ action: "service.ticket_customer_reply", entity: "support_ticket", entityId: ticketId, data: { messageId, guest: true }, actorId: null, actorEmail: null, ip: auditIp(ip) });
    revalidatePath("/[locale]/support/ticket", "page");
    return null;
  });
}

/* ------------------------------------------------------------------ */
/* Retouren und Reklamationen                                          */
/* ------------------------------------------------------------------ */

const returnSchema = z.object({
  orderId: z.uuid(key("invalid")),
  kind: z.enum(["return", "complaint"], key("invalid")),
  reason: z.enum(RETURN_REASONS, key("invalid")),
  note: z.string().trim().max(2000, key("too_long")),
});

/** Mengen aus den Feldern qty_<orderItemId>; 0 bzw. leer = nicht zuruecksenden. */
function readItems(formData: FormData): { orderItemId: string; quantity: number }[] {
  const items: { orderItemId: string; quantity: number }[] = [];
  for (const [name, value] of formData.entries()) {
    if (!name.startsWith("qty_") || typeof value !== "string") continue;
    const orderItemId = name.slice(4);
    const quantity = Number.parseInt(value, 10);
    if (!z.uuid().safeParse(orderItemId).success || !Number.isInteger(quantity) || quantity < 0 || quantity > 10_000) {
      throw new z.ZodError([{ code: "custom", path: ["items"], message: key("invalid"), input: value }]);
    }
    if (quantity > 0) items.push({ orderItemId, quantity });
  }
  if (items.length === 0) throw new z.ZodError([{ code: "custom", path: ["items"], message: key("required"), input: null }]);
  return items;
}

export async function createAccountReturnAction(_previous: FormState<{ number: string }>, formData: FormData): Promise<ActionResult<{ number: string }>> {
  const locale = formLocale(formData);
  return runAction(async () => {
    const user = await requireUser();
    const ip = await limitByIp("return-create", 20, 60 * 60);
    await limitByUser("return-create", user.id, 10, 60 * 60);
    const input = returnSchema.parse({ orderId: field(formData, "orderId"), kind: field(formData, "kind"), reason: field(formData, "reason"), note: field(formData, "note") });
    const items = readItems(formData);
    const created = await createReturnRequest({ orderId: input.orderId, userId: user.id, kind: input.kind, reason: input.reason, customerNote: input.note || null, items });
    await writeAudit({ action: "service.return_requested", entity: "return_request", entityId: created.returnRequestId, data: { number: created.number, kind: input.kind, items: items.length }, actorId: user.id, actorEmail: user.email, ip: auditIp(ip) });
    revalidatePath(ACCOUNT_LAYOUT, "layout");
    redirect(`/${locale}/account/returns?created=${encodeURIComponent(created.number)}`);
  });
}

const guestReturnSchema = returnSchema.extend({ orderNumber: z.string().trim().min(1).max(40), token: z.string().min(16).max(256) });

export async function createGuestReturnAction(_previous: FormState<{ number: string }>, formData: FormData): Promise<ActionResult<{ number: string }>> {
  return runAction(async () => {
    const ip = await limitByIp("guest-return", 10, 60 * 60);
    const input = guestReturnSchema.parse({
      orderId: field(formData, "orderId"),
      kind: field(formData, "kind"),
      reason: field(formData, "reason"),
      note: field(formData, "note"),
      orderNumber: field(formData, "orderNumber"),
      token: field(formData, "token"),
    });
    const items = readItems(formData);
    const created = await createReturnRequest({
      orderId: input.orderId,
      orderAccess: { orderNumber: input.orderNumber, accessToken: input.token },
      kind: input.kind,
      reason: input.reason,
      customerNote: input.note || null,
      items,
    });
    await writeAudit({ action: "service.return_requested", entity: "return_request", entityId: created.returnRequestId, data: { number: created.number, kind: input.kind, guest: true }, actorId: null, actorEmail: null, ip: auditIp(ip) });
    return { number: created.number };
  });
}

/* ------------------------------------------------------------------ */
/* Wunschliste und Bewertungen (Module des Shop-Bereichs)              */
/* ------------------------------------------------------------------ */

export async function removeWishlistItemAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  const locale = formLocale(formData);
  return runAction(async () => {
    const user = await requireUser();
    const ip = await limitByIp("wishlist", 120, 15 * 60);
    const { productId } = z.object({ productId: z.uuid(key("invalid")) }).parse({ productId: field(formData, "productId") });
    await removeFromWishlist({ userId: user.id }, productId, locale);
    await writeAudit({ action: "wishlist.item_removed", entity: "product", entityId: productId, actorId: user.id, actorEmail: user.email, ip: auditIp(ip) });
    revalidatePath(ACCOUNT_LAYOUT, "layout");
    return null;
  });
}

const reviewSchema = z.object({
  orderItemId: z.uuid(key("invalid")),
  rating: z.coerce.number().int(key("required")).min(1, key("required")).max(5, key("invalid")),
  title: z.string().trim().max(120, key("too_long")),
  body: z.string().trim().max(4000, key("too_long")),
  authorName: z.string().trim().max(60, key("too_long")),
});

export async function submitReviewAction(_previous: FormState<{ status: "pending" | "published" }>, formData: FormData): Promise<ActionResult<{ status: "pending" | "published" }>> {
  const locale = formLocale(formData);
  return runAction(async () => {
    const user = await requireUser();
    const ip = await limitByIp("review", 30, 60 * 60);
    await limitByUser("review", user.id, 20, 60 * 60);
    const input = reviewSchema.parse({
      orderItemId: field(formData, "orderItemId"),
      rating: field(formData, "rating") || "0",
      title: field(formData, "title"),
      body: field(formData, "body"),
      authorName: field(formData, "authorName"),
    });
    const result = await submitReview({
      orderItemId: input.orderItemId,
      userId: user.id,
      rating: input.rating,
      title: input.title || null,
      body: input.body || null,
      authorName: input.authorName || null,
      locale,
    });
    await writeAudit({ action: "review.submitted", entity: "product_review", entityId: result.reviewId, data: { rating: input.rating, status: result.status }, actorId: user.id, actorEmail: user.email, ip: auditIp(ip) });
    revalidatePath(ACCOUNT_LAYOUT, "layout");
    return { status: result.status };
  });
}
