import "server-only";
import { timingSafeEqual } from "node:crypto";
import { and, asc, count, desc, eq, ilike, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { orders, supportTickets, ticketMessages, users, type TicketAttachment } from "@/db/schema";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { STAFF_ROLES } from "@/lib/permissions";
import {
  DomainError,
  type Paginated,
  type ServiceModule,
  type TicketMessageView,
  type TicketPriority,
  type TicketStatus,
  type TicketType,
  type TicketView,
} from "@/server/contracts";
import { hashToken, randomToken } from "@/server/auth";
import { rateLimit } from "@/server/auth/rate-limit";
import { queueServiceEmail } from "./emails";
import { nextServiceNumber } from "./numbers";
import { notifyOperator } from "./operator";
import { canTicketTransition, statusAfterMessage, TICKET_CHANNELS, TICKET_PRIORITIES, TICKET_STATUSES, TICKET_TYPES } from "./states";

type TicketRow = typeof supportTickets.$inferSelect;
export type TicketSummary = Omit<TicketView, "messages">;
/** Verwaltungsansicht: zusaetzlich Name des Zugewiesenen und Autorennamen. */
export type AdminTicketView = TicketView & { priority: TicketPriority; assignedName: string | null; customerName: string | null };

const MAX_BODY = 5000;
const DUMMY_HASH = "0".repeat(64);
export const AUTO_CLOSE_RESOLVED_DAYS = 14;
/** Hoechstzahl Gast-Tickets (und damit Eingangsbestaetigungen) je Empfaengeradresse und Tag. */
export const GUEST_TICKETS_PER_RECIPIENT_PER_DAY = 3;

const attachmentSchema = z.object({
  name: z.string().trim().min(1).max(200),
  url: z
    .string()
    .trim()
    .max(2000)
    .refine((value) => /^https?:\/\//i.test(value), "nur http(s)"),
  contentType: z.string().max(100).nullish(),
  sizeBytes: z.number().int().min(0).max(50_000_000).nullish(),
});

const createSchema = z.object({
  email: z.string().trim().toLowerCase().max(320).pipe(z.email()),
  userId: z.uuid().nullish(),
  orderId: z.uuid().nullish(),
  type: z.enum(TICKET_TYPES),
  subject: z.string().trim().min(3).max(200),
  body: z.string().trim().min(1).max(MAX_BODY),
  locale: z.enum(SUPPORTED_LOCALES),
  channel: z.enum(TICKET_CHANNELS).default("web"),
  attachments: z.array(attachmentSchema).max(5).default([]),
});

const messageSchema = z.object({
  ticketId: z.uuid(),
  authorType: z.enum(["customer", "staff", "assistant", "system"]),
  authorId: z.uuid().nullish(),
  body: z.string().trim().min(1).max(MAX_BODY),
  internal: z.boolean().default(false),
  attachments: z.array(attachmentSchema).max(5).default([]),
});

function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new DomainError("validation", result.error.message);
  return result.data;
}

/** Vergleich zweier SHA-256-Hexwerte in konstanter Zeit. */
export function hashesEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function toSummary(row: TicketRow, orderNumber: string | null): TicketSummary {
  return {
    id: row.id,
    number: row.number,
    email: row.email,
    userId: row.userId,
    orderId: row.orderId,
    orderNumber,
    type: row.type,
    status: row.status,
    priority: row.priority,
    channel: row.channel,
    subject: row.subject,
    locale: row.locale,
    assignedTo: row.assignedTo,
    createdAt: row.createdAt,
    lastMessageAt: row.lastMessageAt,
  };
}

async function loadMessages(db: DbOrTx, ticketId: string, includeInternal: boolean): Promise<TicketMessageView[]> {
  const rows = await db
    .select({
      id: ticketMessages.id,
      authorType: ticketMessages.authorType,
      authorName: users.name,
      body: ticketMessages.body,
      internal: ticketMessages.internal,
      attachments: ticketMessages.attachments,
      createdAt: ticketMessages.createdAt,
    })
    .from(ticketMessages)
    .leftJoin(users, eq(users.id, ticketMessages.authorId))
    .where(includeInternal ? eq(ticketMessages.ticketId, ticketId) : and(eq(ticketMessages.ticketId, ticketId), eq(ticketMessages.internal, false)))
    .orderBy(asc(ticketMessages.createdAt), asc(ticketMessages.id));
  return rows.map((row) => ({
    ...row,
    // Kunden sehen bei Mitarbeiterantworten keinen Namen aus der Verwaltung, nur "Kundenservice" (UI).
    authorName: includeInternal ? row.authorName : row.authorType === "customer" ? row.authorName : null,
  }));
}

async function orderNumberOf(db: DbOrTx, orderId: string | null): Promise<string | null> {
  if (!orderId) return null;
  return (await db.select({ number: orders.number }).from(orders).where(eq(orders.id, orderId)).limit(1))[0]?.number ?? null;
}

/* ------------------------------------------------------------------ */
/* Anlegen und Nachrichten                                             */
/* ------------------------------------------------------------------ */

export const createTicket: ServiceModule["createTicket"] = async (raw) => {
  const input = parse(createSchema, raw);
  const db = await getDb();

  if (input.orderId) {
    // Bestellbezug nur zu eigener Bestellung: per Konto oder (Gast) per Bestell-E-Mail. Sonst wie "nicht gefunden".
    const order = (await db.select({ userId: orders.userId, email: orders.email }).from(orders).where(eq(orders.id, input.orderId)).limit(1))[0];
    const owned = order && (input.userId ? order.userId === input.userId : order.email.trim().toLowerCase() === input.email);
    if (!owned) throw new DomainError("order_not_found", "Bestellung gehoert nicht zu diesem Kunden");
  }

  if (!input.userId) {
    // Gast-Tickets verschicken eine Eingangsbestaetigung an eine frei angegebene Adresse. Begrenzung je
    // Empfaenger (nicht nur je IP), damit der Shop nicht als Versender an fremde Postfaecher missbraucht wird.
    await rateLimit(`service:ticket_received:to:${hashToken(input.email)}`, GUEST_TICKETS_PER_RECIPIENT_PER_DAY, 24 * 3600);
  }

  const accessToken = input.userId ? null : randomToken(32);
  const now = new Date();
  const created = await db.transaction(async (tx) => {
    const number = await nextServiceNumber(tx, "ticket", now);
    const [ticket] = await tx
      .insert(supportTickets)
      .values({
        number,
        userId: input.userId ?? null,
        email: input.email,
        orderId: input.orderId ?? null,
        type: input.type,
        subject: input.subject,
        locale: input.locale,
        channel: input.channel,
        accessTokenHash: accessToken ? hashToken(accessToken) : null,
        lastMessageAt: now,
        // Reklamationen und Zahlungsfragen zuerst sichten.
        priority: input.type === "complaint" || input.type === "payment" ? "high" : "normal",
      })
      .returning({ id: supportTickets.id, number: supportTickets.number });
    if (!ticket) throw new Error("Ticket konnte nicht angelegt werden");
    await tx.insert(ticketMessages).values({
      ticketId: ticket.id,
      authorType: "customer",
      authorId: input.userId ?? null,
      body: input.body,
      attachments: input.attachments as TicketAttachment[],
    });
    await queueServiceEmail(
      {
        to: input.email,
        locale: input.locale,
        data: { kind: "ticket_received", ticketId: ticket.id, ...(accessToken ? { accessToken } : {}) },
        entity: "support_ticket",
        entityId: ticket.id,
        dedupeKey: `service:ticket_received:${ticket.id}`,
      },
      tx,
    );
    return ticket;
  });

  await notifyOperator("ticket_created", { number: created.number, type: input.type, channel: input.channel, subject: input.subject });
  return { ticketId: created.id, number: created.number, accessToken };
};

export const addMessage: ServiceModule["addMessage"] = async (raw) => {
  const input = parse(messageSchema, raw);
  const db = await getDb();
  const result = await db.transaction(async (tx) => {
    const ticket = (await tx.select().from(supportTickets).where(eq(supportTickets.id, input.ticketId)).for("update").limit(1))[0];
    if (!ticket) throw new DomainError("ticket_not_found", "Ticket nicht gefunden");
    if (ticket.status === "closed" && !input.internal) throw new DomainError("ticket_closed", "Ticket ist geschlossen");
    const internal = input.internal && (input.authorType === "staff" || input.authorType === "system");
    const [message] = await tx
      .insert(ticketMessages)
      .values({
        ticketId: ticket.id,
        authorType: input.authorType,
        authorId: input.authorId ?? null,
        body: input.body,
        internal,
        attachments: input.attachments as TicketAttachment[],
      })
      .returning({ id: ticketMessages.id });
    if (!message) throw new Error("Nachricht konnte nicht gespeichert werden");
    const status = statusAfterMessage(ticket.status, input.authorType, internal);
    const now = new Date();
    await tx
      .update(supportTickets)
      .set({
        status,
        lastMessageAt: internal ? ticket.lastMessageAt : now,
        resolvedAt: status === "resolved" ? ticket.resolvedAt : null,
        updatedAt: now,
      })
      .where(eq(supportTickets.id, ticket.id));
    if (input.authorType === "staff" && !internal) {
      await queueServiceEmail(
        {
          to: ticket.email,
          locale: ticket.locale,
          data: { kind: "ticket_reply", ticketId: ticket.id },
          entity: "support_ticket",
          entityId: ticket.id,
          dedupeKey: `service:ticket_reply:${message.id}`,
        },
        tx,
      );
    }
    return { messageId: message.id, notify: input.authorType === "customer" ? ticket : null };
  });
  if (result.notify) await notifyOperator("ticket_customer_reply", { number: result.notify.number, subject: result.notify.subject });
  return { messageId: result.messageId };
};

/* ------------------------------------------------------------------ */
/* Kundenansicht                                                       */
/* ------------------------------------------------------------------ */

const customerRefSchema = z.union([
  z.object({ ticketId: z.uuid(), userId: z.uuid() }),
  z.object({ number: z.string().trim().min(1).max(40), accessToken: z.string().min(16).max(256) }),
]);

/** Ticketzeile fuer einen Kunden (Besitzpruefung) oder null - fremde und unbekannte Tickets sind nicht unterscheidbar. */
export async function findCustomerTicket(ref: Parameters<ServiceModule["getTicketForCustomer"]>[0]): Promise<TicketRow | null> {
  const parsed = customerRefSchema.safeParse(ref);
  if (!parsed.success) return null;
  const db = await getDb();
  if ("ticketId" in parsed.data) {
    const row = (await db.select().from(supportTickets).where(eq(supportTickets.id, parsed.data.ticketId)).limit(1))[0];
    return row && row.userId === parsed.data.userId ? row : null;
  }
  const row = (await db.select().from(supportTickets).where(eq(supportTickets.number, parsed.data.number.toUpperCase())).limit(1))[0];
  // Auch bei unbekannter Nummer vergleichen, damit die Antwortzeit nichts verraet.
  const matches = hashesEqual(hashToken(parsed.data.accessToken), row?.accessTokenHash ?? DUMMY_HASH);
  return row && row.accessTokenHash && matches ? row : null;
}

export const getTicketForCustomer: ServiceModule["getTicketForCustomer"] = async (ref) => {
  const row = await findCustomerTicket(ref);
  if (!row) return null;
  const db = await getDb();
  return { ...toSummary(row, await orderNumberOf(db, row.orderId)), messages: await loadMessages(db, row.id, false) };
};

/** Antwort eines Kunden: prueft den Zugriff (Konto oder Gast-Token) und fuegt die Nachricht hinzu. */
export async function addCustomerReply(
  ref: Parameters<ServiceModule["getTicketForCustomer"]>[0],
  body: string,
  attachments: TicketAttachment[] = [],
): Promise<{ messageId: string; ticketId: string }> {
  const row = await findCustomerTicket(ref);
  if (!row) throw new DomainError("ticket_access_denied", "Kein Zugriff auf dieses Ticket");
  if (row.status === "closed") throw new DomainError("ticket_closed", "Ticket ist geschlossen");
  const { messageId } = await addMessage({ ticketId: row.id, authorType: "customer", authorId: row.userId, body, attachments });
  return { messageId, ticketId: row.id };
}

export const listTicketsForUser: ServiceModule["listTicketsForUser"] = async (userId) => {
  if (!z.uuid().safeParse(userId).success) return [];
  const db = await getDb();
  const rows = await db
    .select({ ticket: supportTickets, orderNumber: orders.number })
    .from(supportTickets)
    .leftJoin(orders, eq(orders.id, supportTickets.orderId))
    .where(eq(supportTickets.userId, userId))
    .orderBy(desc(supportTickets.lastMessageAt), desc(supportTickets.createdAt));
  return rows.map((r) => toSummary(r.ticket, r.orderNumber));
};

/* ------------------------------------------------------------------ */
/* Verwaltung                                                          */
/* ------------------------------------------------------------------ */

const adminQuerySchema = z.object({
  status: z.enum(TICKET_STATUSES).optional(),
  type: z.enum(TICKET_TYPES).optional(),
  /** Benutzer-ID oder "none" (nicht zugewiesen). */
  assignedTo: z.union([z.uuid(), z.literal("none")]).optional(),
  search: z.string().trim().max(200).optional(),
  /** Nur offene Vorgaenge (alles ausser resolved/closed). */
  activeOnly: z.boolean().optional(),
  userId: z.uuid().optional(),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});

export type AdminTicketQuery = z.input<typeof adminQuerySchema>;

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function adminListTicketsExtended(query: AdminTicketQuery = {}): Promise<Paginated<TicketSummary & { assignedName: string | null }>> {
  const q = parse(adminQuerySchema, query);
  const filters: SQL[] = [];
  if (q.status) filters.push(eq(supportTickets.status, q.status));
  else if (q.activeOnly) filters.push(inArray(supportTickets.status, ["open", "waiting_customer", "waiting_staff"]));
  if (q.type) filters.push(eq(supportTickets.type, q.type));
  if (q.assignedTo === "none") filters.push(isNull(supportTickets.assignedTo));
  else if (q.assignedTo) filters.push(eq(supportTickets.assignedTo, q.assignedTo));
  if (q.userId) filters.push(eq(supportTickets.userId, q.userId));
  if (q.search) {
    const pattern = `%${escapeLike(q.search)}%`;
    const match = or(ilike(supportTickets.number, pattern), ilike(supportTickets.email, pattern), ilike(supportTickets.subject, pattern), ilike(orders.number, pattern));
    if (match) filters.push(match);
  }
  const where = filters.length > 0 ? and(...filters) : undefined;
  const db = await getDb();
  const [totalRow] = await db.select({ n: count() }).from(supportTickets).leftJoin(orders, eq(orders.id, supportTickets.orderId)).where(where);
  const rows = await db
    .select({ ticket: supportTickets, orderNumber: orders.number, assignedName: sql<string | null>`coalesce(${users.name}, ${users.email})` })
    .from(supportTickets)
    .leftJoin(orders, eq(orders.id, supportTickets.orderId))
    .leftJoin(users, eq(users.id, supportTickets.assignedTo))
    .where(where)
    .orderBy(
      // Dringendes zuerst, dann juengste Aktivitaet.
      sql`case ${supportTickets.priority} when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end`,
      desc(supportTickets.lastMessageAt),
      desc(supportTickets.createdAt),
    )
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  return {
    items: rows.map((r) => ({ ...toSummary(r.ticket, r.orderNumber), assignedName: r.ticket.assignedTo ? r.assignedName : null })),
    total: totalRow?.n ?? 0,
    page: q.page,
    pageSize: q.pageSize,
  };
}

export const adminListTickets: ServiceModule["adminListTickets"] = async (query) => {
  const result = await adminListTicketsExtended(query ?? {});
  return { ...result, items: result.items.map(({ assignedName: _assignedName, ...rest }) => rest) };
};

export async function adminGetTicketDetail(ticketId: string): Promise<AdminTicketView | null> {
  if (!z.uuid().safeParse(ticketId).success) return null;
  const db = await getDb();
  const row = (await db.select().from(supportTickets).where(eq(supportTickets.id, ticketId)).limit(1))[0];
  if (!row) return null;
  const [assignee, customer] = await Promise.all([
    row.assignedTo ? db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, row.assignedTo)).limit(1) : Promise.resolve([]),
    row.userId ? db.select({ name: users.name }).from(users).where(eq(users.id, row.userId)).limit(1) : Promise.resolve([]),
  ]);
  return {
    ...toSummary(row, await orderNumberOf(db, row.orderId)),
    messages: await loadMessages(db, row.id, true),
    assignedName: assignee[0] ? (assignee[0].name ?? assignee[0].email) : null,
    customerName: customer[0]?.name ?? null,
  };
}

export const adminGetTicket: ServiceModule["adminGetTicket"] = async (ticketId) => adminGetTicketDetail(ticketId);

export const setTicketStatus: ServiceModule["setTicketStatus"] = async (ticketId, status, actorId) => {
  const id = parse(z.uuid(), ticketId);
  const next = parse(z.enum(TICKET_STATUSES), status);
  parse(z.uuid(), actorId);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const ticket = (await tx.select().from(supportTickets).where(eq(supportTickets.id, id)).for("update").limit(1))[0];
    if (!ticket) throw new DomainError("ticket_not_found", "Ticket nicht gefunden");
    if (ticket.status === next) return;
    if (!canTicketTransition(ticket.status, next)) {
      throw new DomainError("invalid_transition", `Statuswechsel ${ticket.status} -> ${next} nicht erlaubt`, { from: ticket.status, to: next });
    }
    const now = new Date();
    await tx
      .update(supportTickets)
      .set({
        status: next,
        resolvedAt: next === "resolved" ? now : next === "closed" ? ticket.resolvedAt : null,
        closedAt: next === "closed" ? now : null,
        updatedAt: now,
      })
      .where(eq(supportTickets.id, id));
    if (next === "resolved") {
      await queueServiceEmail(
        {
          to: ticket.email,
          locale: ticket.locale,
          data: { kind: "ticket_resolved", ticketId: ticket.id },
          entity: "support_ticket",
          entityId: ticket.id,
          dedupeKey: `service:ticket_resolved:${ticket.id}:${now.getTime()}`,
        },
        tx,
      );
    }
  });
};

/** Mitarbeitende, denen Tickets zugewiesen werden koennen (Rollen mit Kundenservice-Rechten). */
export async function listServiceAgents(): Promise<{ id: string; name: string | null; email: string; role: string }[]> {
  const db = await getDb();
  return db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role })
    .from(users)
    .where(and(inArray(users.role, [...STAFF_ROLES]), isNull(users.deletedAt)))
    .orderBy(asc(users.email));
}

export const assignTicket: ServiceModule["assignTicket"] = async (ticketId, assigneeId, actorId) => {
  const id = parse(z.uuid(), ticketId);
  const assignee = parse(z.uuid().nullable(), assigneeId);
  parse(z.uuid(), actorId);
  const db = await getDb();
  if (assignee) {
    const user = (await db.select({ role: users.role, deletedAt: users.deletedAt }).from(users).where(eq(users.id, assignee)).limit(1))[0];
    if (!user || user.deletedAt || !(STAFF_ROLES as readonly string[]).includes(user.role)) {
      throw new DomainError("validation", "Zuweisung nur an Mitarbeitende des Kundenservice");
    }
  }
  const updated = await db
    .update(supportTickets)
    .set({ assignedTo: assignee, updatedAt: new Date() })
    .where(eq(supportTickets.id, id))
    .returning({ id: supportTickets.id });
  if (updated.length === 0) throw new DomainError("ticket_not_found", "Ticket nicht gefunden");
};

export async function setTicketPriority(ticketId: string, priority: TicketPriority): Promise<void> {
  const id = parse(z.uuid(), ticketId);
  const value = parse(z.enum(TICKET_PRIORITIES), priority);
  const db = await getDb();
  const updated = await db.update(supportTickets).set({ priority: value, updatedAt: new Date() }).where(eq(supportTickets.id, id)).returning({ id: supportTickets.id });
  if (updated.length === 0) throw new DomainError("ticket_not_found", "Ticket nicht gefunden");
}

/** Anzahl je Status (Posteingang). */
export async function ticketStatusCounts(): Promise<Record<TicketStatus, number>> {
  const db = await getDb();
  const rows = await db.select({ status: supportTickets.status, n: count() }).from(supportTickets).groupBy(supportTickets.status);
  const out = Object.fromEntries(TICKET_STATUSES.map((s) => [s, 0])) as Record<TicketStatus, number>;
  for (const row of rows) out[row.status] = row.n;
  return out;
}

/**
 * Geloeste Tickets ohne weitere Aktivitaet nach AUTO_CLOSE_RESOLVED_DAYS Tagen schliessen. Idempotent
 * (betrifft nur Status resolved). Liefert die Anzahl geschlossener Tickets.
 */
export async function autoCloseResolvedTickets(now: Date = new Date(), days = AUTO_CLOSE_RESOLVED_DAYS): Promise<number> {
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const db = await getDb();
  const rows = await db
    .update(supportTickets)
    .set({ status: "closed", closedAt: now, updatedAt: now })
    .where(and(eq(supportTickets.status, "resolved"), lt(supportTickets.resolvedAt, cutoff)))
    .returning({ id: supportTickets.id });
  return rows.length;
}

export type { TicketType };
