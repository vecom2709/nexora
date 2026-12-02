import "server-only";
import { and, asc, count, desc, eq, ilike, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { orderItems, orders, refunds, returnRequestItems, returnRequests, shipments } from "@/db/schema";
import { roundHalfUp } from "@/lib/money";
import { DomainError, type Paginated, type ReturnRequestView, type ReturnStatus, type ServiceModule } from "@/server/contracts";
import { getOrderByAccessToken } from "@/server/orders";
import { refundOrder } from "@/server/payments";
import { getSettings } from "@/server/settings";
import { queueServiceEmail } from "./emails";
import { nextServiceNumber } from "./numbers";
import { notifyOperator } from "./operator";
import { canReturnTransition, RETURN_KINDS, RETURN_REASONS, RETURN_STATUSES, returnBlocksQuantity, returnCountsAsReturned } from "./states";

/**
 * Retouren (Widerruf) und Reklamationen.
 *
 * Bestand wird bei Retouren bewusst NICHT automatisch zurueckgebucht: Im Dropshipping liegt die Ware nie
 * in einem eigenen Lager. variants.stock spiegelt den Lieferantenbestand (Feed-Abgleich); zurueckgesandte
 * Ware geht an den Lieferanten bzw. die Ruecksendeadresse und wird dort geprueft. Eine automatische
 * Gutschrift wuerde Bestand vortaeuschen, den der Lieferant nicht liefern kann (Ueberverkauf). Ob ein
 * Artikel wieder verkaeuflich ist, entscheidet der naechste Feed-Abgleich bzw. die Verwaltung manuell.
 */

type OrderRow = typeof orders.$inferSelect;
type ReturnRow = typeof returnRequests.$inferSelect;

/** Bestellstatus, zu denen eine Retoure/Reklamation moeglich ist. */
const RETURNABLE_ORDER_STATUSES = ["paid", "processing", "shipped", "delivered", "partially_refunded"] as const;
/** Gesetzliche Gewaehrleistung (Art. 132/133 Codice del Consumo): 24 Monate ab Lieferung. */
export const COMPLAINT_MONTHS = 24;
const DAY_MS = 24 * 60 * 60 * 1000;

function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new DomainError("validation", result.error.message);
  return result.data;
}

function addMonths(date: Date, months: number): Date {
  const out = new Date(date.getTime());
  out.setUTCMonth(out.getUTCMonth() + months);
  return out;
}

/* ------------------------------------------------------------------ */
/* Ruecksendbarkeit                                                    */
/* ------------------------------------------------------------------ */

export type ReturnableItem = {
  orderItemId: string;
  name: string;
  variantTitle: string;
  sku: string;
  quantity: number;
  /** Bereits in nicht abgelehnten Retouren/Reklamationen enthaltene Menge. */
  alreadyRequested: number;
  /** Noch beantragbare Menge. */
  available: number;
  unitGrossCents: number;
};

export type ReturnEligibility = {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  /** Massgebliches Lieferdatum; null = unbekannt bzw. noch nicht geliefert. */
  deliveredAt: Date | null;
  withdrawalDays: number;
  /** Ende der Widerrufsfrist; null, solange das Lieferdatum unbekannt ist (die Frist beginnt erst mit der Lieferung). */
  withdrawalDeadline: Date | null;
  withdrawalOpen: boolean;
  complaintDeadline: Date | null;
  complaintOpen: boolean;
  /** Gruende, warum gar nichts beantragt werden kann (z. B. "order_status"). */
  blockers: string[];
  items: ReturnableItem[];
};

async function loadDeliveredAt(db: DbOrTx, order: OrderRow): Promise<Date | null> {
  if (order.deliveredAt) return order.deliveredAt;
  const rows = await db.select({ deliveredAt: shipments.deliveredAt }).from(shipments).where(eq(shipments.orderId, order.id));
  const dates = rows.map((r) => r.deliveredAt).filter((d): d is Date => d instanceof Date);
  if (dates.length === 0 || dates.length < rows.length) return null;
  // Teillieferungen: die Frist laeuft ab Erhalt der letzten Sendung.
  return new Date(Math.max(...dates.map((d) => d.getTime())));
}

export async function computeEligibility(db: DbOrTx, order: OrderRow, withdrawalDays: number, now: Date = new Date(), excludeReturnId?: string): Promise<ReturnEligibility> {
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).orderBy(asc(orderItems.position));
  const requested = await db
    .select({
      orderItemId: returnRequestItems.orderItemId,
      quantity: returnRequestItems.quantity,
      status: returnRequests.status,
      refundId: returnRequests.refundId,
      returnId: returnRequests.id,
    })
    .from(returnRequestItems)
    .innerJoin(returnRequests, eq(returnRequests.id, returnRequestItems.returnRequestId))
    .where(eq(returnRequests.orderId, order.id));
  const used = new Map<string, number>();
  for (const row of requested) {
    if (!returnBlocksQuantity(row.status, row.refundId) || row.returnId === excludeReturnId) continue;
    used.set(row.orderItemId, (used.get(row.orderItemId) ?? 0) + row.quantity);
  }

  const deliveredAt = await loadDeliveredAt(db, order);
  const withdrawalDeadline = deliveredAt ? new Date(deliveredAt.getTime() + withdrawalDays * DAY_MS) : null;
  const complaintBase = deliveredAt ?? order.shippedAt ?? order.paidAt;
  const complaintDeadline = complaintBase ? addMonths(complaintBase, COMPLAINT_MONTHS) : null;

  const blockers: string[] = [];
  if (!(RETURNABLE_ORDER_STATUSES as readonly string[]).includes(order.status)) blockers.push("order_status");

  return {
    orderId: order.id,
    orderNumber: order.number,
    orderStatus: order.status,
    deliveredAt,
    withdrawalDays,
    withdrawalDeadline,
    // Vor der Lieferung (Datum unbekannt) ist der Widerruf bereits moeglich; die Frist beginnt erst mit Erhalt.
    withdrawalOpen: blockers.length === 0 && (withdrawalDeadline === null || withdrawalDeadline.getTime() >= now.getTime()),
    complaintDeadline,
    complaintOpen: blockers.length === 0 && (complaintDeadline === null || complaintDeadline.getTime() >= now.getTime()),
    blockers,
    items: items.map((item) => {
      const already = used.get(item.id) ?? 0;
      return {
        orderItemId: item.id,
        name: item.name,
        variantTitle: item.variantTitle,
        sku: item.sku,
        quantity: item.quantity,
        alreadyRequested: already,
        available: Math.max(0, item.quantity - already),
        unitGrossCents: item.unitGrossCents,
      };
    }),
  };
}

/** Zugriff auf eine Bestellung: eigenes Konto oder Gast mit Bestellnummer + Zugriffstoken. Sonst order_not_found. */
async function resolveOrderAccess(input: { orderId: string; userId?: string | null; orderAccess?: { orderNumber: string; accessToken: string } }): Promise<OrderRow> {
  const db = await getDb();
  const order = (await db.select().from(orders).where(eq(orders.id, input.orderId)).limit(1))[0];
  if (input.userId) {
    if (!order || order.userId !== input.userId) throw new DomainError("order_not_found", "Bestellung nicht gefunden");
    return order;
  }
  if (input.orderAccess) {
    const view = await getOrderByAccessToken(input.orderAccess.orderNumber, input.orderAccess.accessToken);
    if (!view || !order || view.id !== order.id) throw new DomainError("order_not_found", "Bestellung nicht gefunden");
    return order;
  }
  throw new DomainError("order_not_found", "Bestellung nicht gefunden");
}

/** Ruecksendbarkeit einer eigenen Bestellung (Kundenportal / Gastseite). */
export async function getReturnEligibility(input: {
  orderId: string;
  userId?: string | null;
  orderAccess?: { orderNumber: string; accessToken: string };
}): Promise<ReturnEligibility> {
  const order = await resolveOrderAccess(input);
  const settings = await getSettings();
  return computeEligibility(await getDb(), order, settings.legal.withdrawalDays);
}

/**
 * Ruecksendbarkeit ohne Zugriffspruefung - nur fuer Aufrufer, die den Besitz bereits geprueft haben
 * (z. B. der Assistent nach Anmeldung oder Bestellnummer + Zugriffstoken).
 */
export async function getReturnEligibilityForVerifiedOrder(orderId: string): Promise<ReturnEligibility | null> {
  if (!z.uuid().safeParse(orderId).success) return null;
  const db = await getDb();
  const order = (await db.select().from(orders).where(eq(orders.id, orderId)).limit(1))[0];
  if (!order) return null;
  const settings = await getSettings();
  return computeEligibility(db, order, settings.legal.withdrawalDays);
}

/* ------------------------------------------------------------------ */
/* Anlegen                                                             */
/* ------------------------------------------------------------------ */

const createSchema = z.object({
  orderId: z.uuid(),
  userId: z.uuid().nullish(),
  orderAccess: z.object({ orderNumber: z.string().trim().min(1).max(40), accessToken: z.string().min(16).max(256) }).optional(),
  kind: z.enum(RETURN_KINDS),
  reason: z.enum(RETURN_REASONS),
  customerNote: z.string().trim().max(2000).nullish(),
  items: z
    .array(z.object({ orderItemId: z.uuid(), quantity: z.number().int().min(1).max(10_000), reason: z.string().trim().max(500).nullish() }))
    .min(1)
    .max(100),
});

export const createReturnRequest: ServiceModule["createReturnRequest"] = async (raw) => {
  const input = parse(createSchema, raw);
  if (new Set(input.items.map((i) => i.orderItemId)).size !== input.items.length) throw new DomainError("validation", "Position doppelt");
  // Ein Widerruf braucht keine Begruendung (Art. 52 Codice del Consumo); der Grundcode dient nur der Statistik.
  const accessOrder = await resolveOrderAccess(input);
  const settings = await getSettings();
  const db = await getDb();
  const now = new Date();

  const created = await db.transaction(async (tx) => {
    // Sperre auf der Bestellung serialisiert parallele Antraege (Mengenpruefung).
    const order = (await tx.select().from(orders).where(eq(orders.id, accessOrder.id)).for("update").limit(1))[0];
    if (!order) throw new DomainError("order_not_found", "Bestellung nicht gefunden");
    const eligibility = await computeEligibility(tx, order, settings.legal.withdrawalDays, now);
    if (eligibility.blockers.length > 0) throw new DomainError("return_not_allowed", "Bestellstatus erlaubt keine Retoure", { status: order.status });
    if (input.kind === "return" && !eligibility.withdrawalOpen) throw new DomainError("return_not_allowed", "Widerrufsfrist abgelaufen", { deadline: eligibility.withdrawalDeadline });
    if (input.kind === "complaint" && !eligibility.complaintOpen) throw new DomainError("return_not_allowed", "Gewaehrleistungsfrist abgelaufen");
    const byId = new Map(eligibility.items.map((i) => [i.orderItemId, i]));
    for (const item of input.items) {
      const own = byId.get(item.orderItemId);
      if (!own) throw new DomainError("return_not_allowed", "Position gehoert nicht zur Bestellung", { orderItemId: item.orderItemId });
      if (item.quantity > own.available) {
        throw new DomainError("return_quantity_exceeded", "Menge uebersteigt die beantragbare Menge", { orderItemId: item.orderItemId, available: own.available });
      }
    }
    const number = await nextServiceNumber(tx, "return", now);
    const [request] = await tx
      .insert(returnRequests)
      .values({
        number,
        kind: input.kind,
        orderId: order.id,
        userId: order.userId,
        reason: input.reason,
        customerNote: input.customerNote ?? null,
      })
      .returning({ id: returnRequests.id, number: returnRequests.number });
    if (!request) throw new Error("Retoure konnte nicht angelegt werden");
    await tx.insert(returnRequestItems).values(
      input.items.map((item) => ({ returnRequestId: request.id, orderItemId: item.orderItemId, quantity: item.quantity, reason: item.reason ?? null })),
    );
    await queueServiceEmail(
      {
        to: order.email,
        locale: order.locale,
        data: { kind: "return_received", returnRequestId: request.id },
        entity: "return_request",
        entityId: request.id,
        dedupeKey: `service:return_received:${request.id}`,
      },
      tx,
    );
    return { ...request, orderNumber: order.number };
  });

  await notifyOperator(input.kind === "complaint" ? "complaint_created" : "return_requested", { number: created.number, orderNumber: created.orderNumber });
  return { returnRequestId: created.id, number: created.number };
};

/* ------------------------------------------------------------------ */
/* Ansichten                                                           */
/* ------------------------------------------------------------------ */

async function buildViews(db: DbOrTx, rows: { request: ReturnRow; orderNumber: string }[]): Promise<ReturnRequestView[]> {
  if (rows.length === 0) return [];
  const items = await db
    .select({
      returnRequestId: returnRequestItems.returnRequestId,
      orderItemId: returnRequestItems.orderItemId,
      quantity: returnRequestItems.quantity,
      reason: returnRequestItems.reason,
      name: orderItems.name,
      position: orderItems.position,
    })
    .from(returnRequestItems)
    .innerJoin(orderItems, eq(orderItems.id, returnRequestItems.orderItemId))
    .where(inArray(returnRequestItems.returnRequestId, rows.map((r) => r.request.id)))
    .orderBy(asc(orderItems.position));
  return rows.map(({ request, orderNumber }) => ({
    id: request.id,
    number: request.number,
    kind: request.kind,
    orderId: request.orderId,
    orderNumber,
    status: request.status,
    reason: request.reason,
    customerNote: request.customerNote,
    staffNote: request.staffNote,
    refundId: request.refundId,
    labelUrl: request.labelUrl,
    items: items.filter((i) => i.returnRequestId === request.id).map((i) => ({ orderItemId: i.orderItemId, name: i.name, quantity: i.quantity, reason: i.reason })),
    createdAt: request.createdAt,
  }));
}

export const listReturnRequestsForUser: ServiceModule["listReturnRequestsForUser"] = async (userId) => {
  if (!z.uuid().safeParse(userId).success) return [];
  const db = await getDb();
  // Besitz ueber die Bestellung (nicht nur return_requests.user_id): massgeblich ist, wem die Bestellung gehoert.
  const rows = await db
    .select({ request: returnRequests, orderNumber: orders.number })
    .from(returnRequests)
    .innerJoin(orders, eq(orders.id, returnRequests.orderId))
    .where(eq(orders.userId, userId))
    .orderBy(desc(returnRequests.createdAt));
  return buildViews(db, rows);
};

/** Retouren einer Bestellung (fuer das Bestelldetail; Aufrufer hat den Besitz bereits geprueft). */
export async function listReturnRequestsForOrder(orderId: string): Promise<ReturnRequestView[]> {
  if (!z.uuid().safeParse(orderId).success) return [];
  const db = await getDb();
  const rows = await db
    .select({ request: returnRequests, orderNumber: orders.number })
    .from(returnRequests)
    .innerJoin(orders, eq(orders.id, returnRequests.orderId))
    .where(eq(returnRequests.orderId, orderId))
    .orderBy(desc(returnRequests.createdAt));
  return buildViews(db, rows);
}

const adminQuerySchema = z.object({
  status: z.enum(RETURN_STATUSES).optional(),
  kind: z.enum(RETURN_KINDS).optional(),
  search: z.string().trim().max(200).optional(),
  userId: z.uuid().optional(),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});
export type AdminReturnQuery = z.input<typeof adminQuerySchema>;

export async function adminListReturnRequestsExtended(query: AdminReturnQuery = {}): Promise<Paginated<ReturnRequestView & { email: string }>> {
  const q = parse(adminQuerySchema, query);
  const filters: SQL[] = [];
  if (q.status) filters.push(eq(returnRequests.status, q.status));
  if (q.kind) filters.push(eq(returnRequests.kind, q.kind));
  if (q.userId) filters.push(eq(orders.userId, q.userId));
  if (q.search) {
    const pattern = `%${q.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const match = or(ilike(returnRequests.number, pattern), ilike(orders.number, pattern), ilike(orders.email, pattern));
    if (match) filters.push(match);
  }
  const where = filters.length > 0 ? and(...filters) : undefined;
  const db = await getDb();
  const [totalRow] = await db.select({ n: count() }).from(returnRequests).innerJoin(orders, eq(orders.id, returnRequests.orderId)).where(where);
  const rows = await db
    .select({ request: returnRequests, orderNumber: orders.number, email: orders.email })
    .from(returnRequests)
    .innerJoin(orders, eq(orders.id, returnRequests.orderId))
    .where(where)
    .orderBy(desc(returnRequests.createdAt))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const views = await buildViews(db, rows);
  return { items: views.map((view, index) => ({ ...view, email: rows[index]?.email ?? "" })), total: totalRow?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export const adminListReturnRequests: ServiceModule["adminListReturnRequests"] = async (query) => {
  const result = await adminListReturnRequestsExtended(query ?? {});
  return { ...result, items: result.items.map(({ email: _email, ...rest }) => rest) };
};

export type ReturnRefundBreakdown = {
  /** Anteil der Positionen (brutto, nach anteiligem Bestellrabatt). */
  itemsCents: number;
  /** Bei vollstaendigem Widerruf zusaetzlich die Standard-Versandkosten (Art. 57 Codice del Consumo). */
  shippingCents: number;
  amountCents: number;
  /** Noch nicht erstatteter Bestellbetrag. */
  remainingCents: number;
  fullReturn: boolean;
};

export type AdminReturnDetail = ReturnRequestView & {
  email: string;
  userId: string | null;
  orderStatus: string;
  orderTotalCents: number;
  orderRefundedCents: number;
  approvedAt: Date | null;
  receivedAt: Date | null;
  closedAt: Date | null;
  refund: ReturnRefundBreakdown;
  refundStatus: string | null;
  refundAmountCents: number | null;
};

/**
 * Erstattungsbetrag einer Retoure aus ihren Positionen:
 * - je Position anteilig grossCents * Menge / bestellte Menge. order_items.gross_cents ist bereits der Betrag
 *   NACH dem auf die Positionen verteilten Bestellrabatt (checkout/place-order.ts) - kein zweiter Abzug,
 * - deckt die Retoure zusammen mit den uebrigen tatsaechlich zurueckgegebenen Retouren (eingegangen, erstattet,
 *   geschlossen mit Erstattung; siehe returnCountsAsReturned) die ganze Bestellung ab, wird der gesamte
 *   Restbetrag erstattet (inkl. Standardversand). Nur beantragte/genehmigte oder ohne Erstattung geschlossene
 *   Antraege zaehlen nicht,
 * - nie mehr als der noch nicht erstattete Betrag.
 */
export async function computeReturnRefund(db: DbOrTx, request: ReturnRow, order: OrderRow): Promise<ReturnRefundBreakdown> {
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const own = await db.select().from(returnRequestItems).where(eq(returnRequestItems.returnRequestId, request.id));
  const others = await db
    .select({ orderItemId: returnRequestItems.orderItemId, quantity: returnRequestItems.quantity, status: returnRequests.status, refundId: returnRequests.refundId })
    .from(returnRequestItems)
    .innerJoin(returnRequests, eq(returnRequests.id, returnRequestItems.returnRequestId))
    .where(and(eq(returnRequests.orderId, order.id), ne(returnRequests.id, request.id)));
  // Die eigene Retoure zaehlt immer mit (sie wird gerade erstattet bzw. bewertet).
  const all = [
    ...own.map((line) => ({ orderItemId: line.orderItemId, quantity: line.quantity })),
    ...others.filter((line) => returnCountsAsReturned(line.status, line.refundId)),
  ];
  const [reservedRow] = await db
    .select({ total: sql<string>`coalesce(sum(${refunds.amountCents}), 0)` })
    .from(refunds)
    .where(and(eq(refunds.orderId, order.id), ne(refunds.status, "failed")));
  const reserved = Math.max(Number(reservedRow?.total ?? 0), order.refundedCents);
  const remainingCents = Math.max(0, order.totalCents - reserved);

  const byId = new Map(items.map((i) => [i.id, i]));
  let raw = 0;
  for (const line of own) {
    const item = byId.get(line.orderItemId);
    if (!item || item.quantity <= 0) continue;
    raw += (item.grossCents * line.quantity) / item.quantity;
  }
  const itemsCents = roundHalfUp(raw);

  const covered = new Map<string, number>();
  for (const line of all) covered.set(line.orderItemId, (covered.get(line.orderItemId) ?? 0) + line.quantity);
  const fullReturn = items.length > 0 && items.every((item) => (covered.get(item.id) ?? 0) >= item.quantity);

  if (fullReturn) {
    return { itemsCents: Math.min(itemsCents, remainingCents), shippingCents: Math.max(0, remainingCents - itemsCents), amountCents: remainingCents, remainingCents, fullReturn };
  }
  const amountCents = Math.min(itemsCents, remainingCents);
  return { itemsCents: amountCents, shippingCents: 0, amountCents, remainingCents, fullReturn };
}

export async function adminGetReturnRequest(id: string): Promise<AdminReturnDetail | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const db = await getDb();
  const row = (await db.select({ request: returnRequests, order: orders }).from(returnRequests).innerJoin(orders, eq(orders.id, returnRequests.orderId)).where(eq(returnRequests.id, id)).limit(1))[0];
  if (!row) return null;
  const [view] = await buildViews(db, [{ request: row.request, orderNumber: row.order.number }]);
  if (!view) return null;
  const refund = row.request.refundId ? (await db.select({ status: refunds.status, amountCents: refunds.amountCents }).from(refunds).where(eq(refunds.id, row.request.refundId)).limit(1))[0] : undefined;
  return {
    ...view,
    email: row.order.email,
    userId: row.order.userId,
    orderStatus: row.order.status,
    orderTotalCents: row.order.totalCents,
    orderRefundedCents: row.order.refundedCents,
    approvedAt: row.request.approvedAt,
    receivedAt: row.request.receivedAt,
    closedAt: row.request.closedAt,
    refund: await computeReturnRefund(db, row.request, row.order),
    refundStatus: refund?.status ?? null,
    refundAmountCents: refund?.amountCents ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Statuswechsel und Erstattung                                        */
/* ------------------------------------------------------------------ */

const statusOptsSchema = z
  .object({
    staffNote: z.string().trim().max(2000).nullish(),
    refundId: z.uuid().nullish(),
    labelUrl: z
      .string()
      .trim()
      .max(2000)
      .refine((value) => value === "" || /^https?:\/\//i.test(value), "nur http(s)")
      .nullish(),
  })
  .default({});

export const setReturnStatus: ServiceModule["setReturnStatus"] = async (returnRequestId, status, actorId, opts) => {
  const id = parse(z.uuid(), returnRequestId);
  const next = parse(z.enum(RETURN_STATUSES), status);
  parse(z.uuid(), actorId);
  const options = parse(statusOptsSchema, opts ?? {});
  const db = await getDb();
  await db.transaction(async (tx) => {
    const row = (await tx.select().from(returnRequests).where(eq(returnRequests.id, id)).for("update").limit(1))[0];
    if (!row) throw new DomainError("return_request_not_found", "Retoure nicht gefunden");
    const order = (await tx.select().from(orders).where(eq(orders.id, row.orderId)).limit(1))[0];
    if (!order) throw new DomainError("order_not_found", "Bestellung nicht gefunden");
    const noteChanged = options.staffNote !== undefined || options.labelUrl !== undefined;
    if (row.status === next && !noteChanged) return;
    if (row.status !== next && !canReturnTransition(row.status, next)) {
      throw new DomainError("return_invalid_transition", `Statuswechsel ${row.status} -> ${next} nicht erlaubt`, { from: row.status, to: next });
    }
    let refundId = row.refundId;
    if (next === "refunded" && row.status !== "refunded") {
      if (!options.refundId) throw new DomainError("return_invalid_transition", "Erstattet nur mit Erstattung (refundId)");
      const refund = (await tx.select({ orderId: refunds.orderId, status: refunds.status }).from(refunds).where(eq(refunds.id, options.refundId)).limit(1))[0];
      if (!refund || refund.orderId !== row.orderId || refund.status === "failed") {
        throw new DomainError("return_invalid_transition", "Erstattung gehoert nicht zu dieser Bestellung oder ist fehlgeschlagen");
      }
      refundId = options.refundId;
    }
    const now = new Date();
    await tx
      .update(returnRequests)
      .set({
        status: next,
        refundId,
        staffNote: options.staffNote !== undefined ? options.staffNote || null : row.staffNote,
        labelUrl: options.labelUrl !== undefined ? options.labelUrl || null : row.labelUrl,
        approvedAt: next === "approved" && !row.approvedAt ? now : row.approvedAt,
        receivedAt: next === "received" && !row.receivedAt ? now : row.receivedAt,
        closedAt: next === "closed" ? now : row.closedAt,
        updatedAt: now,
      })
      .where(eq(returnRequests.id, id));
    if (row.status !== next && (next === "approved" || next === "rejected")) {
      await queueServiceEmail(
        {
          to: order.email,
          locale: order.locale,
          data: { kind: next === "approved" ? "return_approved" : "return_rejected", returnRequestId: row.id },
          entity: "return_request",
          entityId: row.id,
          dedupeKey: `service:return_${next}:${row.id}`,
        },
        tx,
      );
    }
  });
};

/**
 * Erstattung einer eingegangenen Retoure: Betrag aus den Positionen (computeReturnRefund), Ausfuehrung ueber
 * payments.refundOrder (Stripe; Abschluss per Webhook -> Gutschrift), danach Status "refunded".
 * Schutz gegen Doppelklick: Compare-and-swap auf updated_at vor dem Stripe-Aufruf.
 */
export async function refundReturnRequest(returnRequestId: string, actorId: string): Promise<{ refundId: string; amountCents: number }> {
  const id = parse(z.uuid(), returnRequestId);
  parse(z.uuid(), actorId);
  const db = await getDb();
  const row = (await db.select().from(returnRequests).where(eq(returnRequests.id, id)).limit(1))[0];
  if (!row) throw new DomainError("return_request_not_found", "Retoure nicht gefunden");
  if (row.status !== "received" || row.refundId) throw new DomainError("return_invalid_transition", "Erstattung nur fuer eingegangene Retouren ohne Erstattung");
  const order = (await db.select().from(orders).where(eq(orders.id, row.orderId)).limit(1))[0];
  if (!order) throw new DomainError("order_not_found", "Bestellung nicht gefunden");
  const breakdown = await computeReturnRefund(db, row, order);
  if (breakdown.amountCents <= 0) throw new DomainError("return_not_allowed", "Kein erstattbarer Betrag");

  const claimed = await db
    .update(returnRequests)
    .set({ updatedAt: new Date() })
    .where(and(eq(returnRequests.id, id), eq(returnRequests.status, "received"), eq(returnRequests.updatedAt, row.updatedAt), sql`${returnRequests.refundId} is null`))
    .returning({ id: returnRequests.id });
  if (claimed.length === 0) throw new DomainError("return_invalid_transition", "Retoure wurde gleichzeitig bearbeitet");

  const { refundId } = await refundOrder({ orderId: order.id, amountCents: breakdown.amountCents, reason: `return ${row.number}`, actorId });
  await setReturnStatus(id, "refunded", actorId, { refundId });
  await queueServiceEmail({
    to: order.email,
    locale: order.locale,
    data: { kind: "return_refunded", returnRequestId: row.id, amountCents: breakdown.amountCents },
    entity: "return_request",
    entityId: row.id,
    dedupeKey: `service:return_refunded:${row.id}`,
  });
  return { refundId, amountCents: breakdown.amountCents };
}

export type { ReturnStatus };
