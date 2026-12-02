import "server-only";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  addresses,
  auditLog,
  authTokens,
  carts,
  gdprRequests,
  invoices,
  orderItems,
  orders,
  rateLimits,
  sessions,
  shipments,
  users,
  type AddressSnapshot,
} from "@/db/schema";
import { DomainError, type SessionUser } from "@/server/contracts";
import { assertRoleRemovable } from "./admin";
import { currentIpOrNull, writeAudit } from "./audit";
import { requireAdmin } from "./sessions";
import { parseInput, uuidSchema } from "./shared";

export type GdprRequest = typeof gdprRequests.$inferSelect;

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export type UserDataExport = {
  exportedAt: string;
  /** Hinweis zur Rechtsgrundlage der weiter gespeicherten Daten. */
  retentionNotice: string;
  profile: {
    id: string;
    email: string;
    name: string | null;
    locale: string;
    role: string;
    emailVerifiedAt: string | null;
    twoFactorEnabledAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  consents: {
    marketing: { granted: boolean; grantedAt: string | null };
    /** Zustimmung zu AGB und Widerrufsbelehrung je Bestellung. */
    terms: { orderNumber: string; acceptedAt: string }[];
  };
  addresses: {
    id: string;
    name: string;
    company: string | null;
    line1: string;
    line2: string | null;
    postalCode: string;
    city: string;
    province: string | null;
    country: string;
    phone: string | null;
    vatNumber: string | null;
    codiceFiscale: string | null;
    sdiCode: string | null;
    pec: string | null;
    isDefault: boolean;
    createdAt: string;
  }[];
  orders: {
    number: string;
    status: string;
    createdAt: string;
    paidAt: string | null;
    shippedAt: string | null;
    deliveredAt: string | null;
    cancelledAt: string | null;
    email: string;
    locale: string;
    currency: string;
    customerType: string;
    vatNumber: string | null;
    codiceFiscale: string | null;
    sdiCode: string | null;
    pec: string | null;
    billingAddress: AddressSnapshot;
    shippingAddress: AddressSnapshot;
    shippingMethodName: string | null;
    discountCode: string | null;
    customerNote: string | null;
    itemsNetCents: number;
    shippingNetCents: number;
    discountNetCents: number;
    taxCents: number;
    totalCents: number;
    refundedCents: number;
    taxCountry: string;
    items: {
      sku: string;
      name: string;
      variantTitle: string;
      quantity: number;
      unitGrossCents: number;
      vatRateBp: number;
      netCents: number;
      vatCents: number;
      grossCents: number;
    }[];
    invoices: { fullNumber: string; type: string; issuedAt: string; totalCents: number }[];
    shipments: { carrier: string | null; trackingNumber: string | null; trackingUrl: string | null; shippedAt: string; deliveredAt: string | null }[];
  }[];
  sessions: { createdAt: string; expiresAt: string; ip: string | null; userAgent: string | null }[];
  privacyRequests: { type: string; status: string; createdAt: string; completedAt: string | null }[];
};

const RETENTION_NOTICE =
  "Bestellungen und Rechnungen werden wegen der zehnjaehrigen Aufbewahrungspflicht (art. 2220 c.c.) auch nach einer Kontoloeschung aufbewahrt.";

/**
 * Auskunft / Datenuebertragbarkeit (Art. 15 und 20 DSGVO): alle zum Konto gespeicherten personenbezogenen Daten
 * als JSON-serialisierbares Objekt. Gastbestellungen mit derselben E-Mail-Adresse werden nur bei
 * bestaetigter Adresse einbezogen. Der Abruf wird in gdpr_requests und im Audit-Log festgehalten.
 */
export async function exportUserData(userId: string, opts: { actor?: SessionUser | null } = {}): Promise<UserDataExport> {
  const id = parseInput(uuidSchema, userId);
  const db = await getDb();
  const user = (await db.select().from(users).where(and(eq(users.id, id), isNull(users.deletedAt))).limit(1))[0];
  if (!user) throw new DomainError("user_not_found", "Benutzer nicht gefunden.");

  const ownOrders =
    user.emailVerifiedAt !== null
      ? or(eq(orders.userId, user.id), sql`lower(${orders.email}) = ${user.email.toLowerCase()}`)
      : eq(orders.userId, user.id);
  const orderRows = await db.select().from(orders).where(ownOrders).orderBy(asc(orders.createdAt));
  const orderIds = orderRows.map((o) => o.id);
  const [itemRows, invoiceRows, shipmentRows] =
    orderIds.length > 0
      ? await Promise.all([
          db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds)),
          db.select().from(invoices).where(inArray(invoices.orderId, orderIds)).orderBy(asc(invoices.issuedAt)),
          db.select().from(shipments).where(inArray(shipments.orderId, orderIds)).orderBy(asc(shipments.shippedAt)),
        ])
      : [[], [], []];
  const addressRows = await db.select().from(addresses).where(eq(addresses.userId, user.id)).orderBy(asc(addresses.createdAt));
  const sessionRows = await db.select().from(sessions).where(eq(sessions.userId, user.id)).orderBy(desc(sessions.createdAt));
  const requestRows = await db.select().from(gdprRequests).where(eq(gdprRequests.userId, user.id)).orderBy(asc(gdprRequests.createdAt));

  const now = new Date();
  await db.insert(gdprRequests).values({ userId: user.id, email: user.email, type: "export", status: "completed", completedAt: now });
  await writeAudit({
    action: "gdpr.data_exported",
    entity: "user",
    entityId: user.id,
    actorId: opts.actor?.id ?? user.id,
    actorEmail: opts.actor?.email ?? user.email,
    ip: await currentIpOrNull(),
  });

  return {
    exportedAt: now.toISOString(),
    retentionNotice: RETENTION_NOTICE,
    profile: {
      id: user.id,
      email: user.email,
      name: user.name,
      locale: user.locale,
      role: user.role,
      emailVerifiedAt: iso(user.emailVerifiedAt),
      twoFactorEnabledAt: iso(user.totpEnabledAt),
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    },
    consents: {
      marketing: { granted: user.marketingConsentAt !== null, grantedAt: iso(user.marketingConsentAt) },
      terms: orderRows.map((o) => ({ orderNumber: o.number, acceptedAt: o.termsAcceptedAt.toISOString() })),
    },
    addresses: addressRows.map((a) => ({
      id: a.id,
      name: a.name,
      company: a.company,
      line1: a.line1,
      line2: a.line2,
      postalCode: a.postalCode,
      city: a.city,
      province: a.province,
      country: a.country,
      phone: a.phone,
      vatNumber: a.vatNumber,
      codiceFiscale: a.codiceFiscale,
      sdiCode: a.sdiCode,
      pec: a.pec,
      isDefault: a.isDefault,
      createdAt: a.createdAt.toISOString(),
    })),
    orders: orderRows.map((o) => ({
      number: o.number,
      status: o.status,
      createdAt: o.createdAt.toISOString(),
      paidAt: iso(o.paidAt),
      shippedAt: iso(o.shippedAt),
      deliveredAt: iso(o.deliveredAt),
      cancelledAt: iso(o.cancelledAt),
      email: o.email,
      locale: o.locale,
      currency: o.currency,
      customerType: o.customerType,
      vatNumber: o.vatNumber,
      codiceFiscale: o.codiceFiscale,
      sdiCode: o.sdiCode,
      pec: o.pec,
      billingAddress: o.billingAddress,
      shippingAddress: o.shippingAddress,
      shippingMethodName: o.shippingMethodName,
      discountCode: o.discountCode,
      customerNote: o.customerNote,
      itemsNetCents: o.itemsNetCents,
      shippingNetCents: o.shippingNetCents,
      discountNetCents: o.discountNetCents,
      taxCents: o.taxCents,
      totalCents: o.totalCents,
      refundedCents: o.refundedCents,
      taxCountry: o.taxCountry,
      items: itemRows
        .filter((i) => i.orderId === o.id)
        .map((i) => ({
          sku: i.sku,
          name: i.name,
          variantTitle: i.variantTitle,
          quantity: i.quantity,
          unitGrossCents: i.unitGrossCents,
          vatRateBp: i.vatRateBp,
          netCents: i.netCents,
          vatCents: i.vatCents,
          grossCents: i.grossCents,
        })),
      invoices: invoiceRows
        .filter((i) => i.orderId === o.id)
        .map((i) => ({ fullNumber: i.fullNumber, type: i.type, issuedAt: i.issuedAt.toISOString(), totalCents: i.totalCents })),
      shipments: shipmentRows
        .filter((s) => s.orderId === o.id)
        .map((s) => ({
          carrier: s.carrier,
          trackingNumber: s.trackingNumber,
          trackingUrl: s.trackingUrl,
          shippedAt: s.shippedAt.toISOString(),
          deliveredAt: iso(s.deliveredAt),
        })),
    })),
    sessions: sessionRows.map((s) => ({ createdAt: s.createdAt.toISOString(), expiresAt: s.expiresAt.toISOString(), ip: s.ip, userAgent: s.userAgent })),
    privacyRequests: requestRows.map((r) => ({ type: r.type, status: r.status, createdAt: r.createdAt.toISOString(), completedAt: iso(r.completedAt) })),
  };
}

/** Anonyme Ersatzadresse eines geloeschten Kontos (eindeutig, nicht zustellbar). */
export function erasedEmail(userId: string): string {
  return `deleted+${userId}@invalid`;
}

/**
 * Nimmt einen Loeschantrag (Art. 17 DSGVO) auf. Ein bereits offener Antrag wird wiederverwendet.
 * Die Loeschung selbst erfolgt mit eraseUser().
 */
export async function requestErasure(userId: string, note?: string | null): Promise<{ requestId: string }> {
  const id = parseInput(uuidSchema, userId);
  const cleanNote = parseInput(z.string().trim().max(1000).nullish(), note) || null;
  const db = await getDb();
  const user = (await db.select().from(users).where(and(eq(users.id, id), isNull(users.deletedAt))).limit(1))[0];
  if (!user) throw new DomainError("user_not_found", "Benutzer nicht gefunden.");
  const open = (
    await db
      .select({ id: gdprRequests.id })
      .from(gdprRequests)
      .where(and(eq(gdprRequests.userId, user.id), eq(gdprRequests.type, "erasure"), eq(gdprRequests.status, "pending")))
      .limit(1)
  )[0];
  if (open) return { requestId: open.id };
  const created = (
    await db.insert(gdprRequests).values({ userId: user.id, email: user.email, type: "erasure", status: "pending", note: cleanNote }).returning({ id: gdprRequests.id })
  )[0];
  if (!created) throw new DomainError("gdpr_request_failed", "Antrag konnte nicht gespeichert werden.");
  await writeAudit({
    action: "gdpr.erasure_requested",
    entity: "user",
    entityId: user.id,
    actorId: user.id,
    actorEmail: user.email,
    ip: await currentIpOrNull(),
  });
  return { requestId: created.id };
}

/**
 * Loescht ein Konto durch Anonymisierung (idempotent):
 * - E-Mail -> deleted+<id>@invalid, Name, Passwort, TOTP und Einwilligungen entfernt, deletedAt gesetzt.
 * - Adressen, Sitzungen, Einmal-Tokens und Warenkoerbe geloescht.
 * - Bestellungen und Rechnungen bleiben wegen der zehnjaehrigen Aufbewahrungspflicht (art. 2220 c.c.)
 *   unveraendert erhalten; nur die Verknuepfung zum Konto (orders.userId) wird geloest.
 * - Offene Loeschantraege werden abgeschlossen; die Antraege verweisen danach nur noch auf die Ersatzadresse.
 * Die Berechtigung prueft der Aufrufer (eigenes Konto nach Passwortabfrage oder Admin).
 * Wirft DomainError("last_admin") bzw. DomainError("last_owner"), wenn es der letzte aktive Administrator bzw. Eigentuemer waere.
 */
export async function eraseUser(userId: string, opts: { actor?: SessionUser | null; note?: string | null } = {}): Promise<void> {
  const id = parseInput(uuidSchema, userId);
  const note = parseInput(z.string().trim().max(1000).nullish(), opts.note) || null;
  const ip = await currentIpOrNull();
  const db = await getDb();
  await db.transaction(async (tx) => {
    const user = (await tx.select().from(users).where(eq(users.id, id)).limit(1).for("update"))[0];
    if (!user) throw new DomainError("user_not_found", "Benutzer nicht gefunden.");
    if (user.deletedAt !== null) return;
    await assertRoleRemovable(tx, user);

    const now = new Date();
    const placeholder = erasedEmail(user.id);

    await tx.update(orders).set({ userId: null }).where(eq(orders.userId, user.id));
    await tx.delete(carts).where(eq(carts.userId, user.id));
    await tx.delete(addresses).where(eq(addresses.userId, user.id));
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
    await tx.delete(authTokens).where(eq(authTokens.userId, user.id));
    await tx.delete(rateLimits).where(eq(rateLimits.key, `totp-step:${user.id}`));
    await tx.update(auditLog).set({ actorEmail: placeholder }).where(eq(auditLog.actorId, user.id));

    const completed = await tx
      .update(gdprRequests)
      .set({ status: "completed", completedAt: now })
      .where(and(eq(gdprRequests.userId, user.id), eq(gdprRequests.type, "erasure"), eq(gdprRequests.status, "pending")))
      .returning({ id: gdprRequests.id });
    if (completed.length === 0) {
      await tx.insert(gdprRequests).values({ userId: user.id, email: placeholder, type: "erasure", status: "completed", note, completedAt: now });
    }
    await tx.update(gdprRequests).set({ email: placeholder }).where(eq(gdprRequests.userId, user.id));

    await tx
      .update(users)
      .set({
        email: placeholder,
        name: null,
        passwordHash: null,
        role: "customer",
        totpSecretEncrypted: null,
        totpEnabledAt: null,
        failedLogins: 0,
        lockedUntil: null,
        emailVerifiedAt: null,
        marketingConsentAt: null,
        deletedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, user.id));

    const selfService = !opts.actor || opts.actor.id === user.id;
    await writeAudit(
      {
        action: "gdpr.user_erased",
        entity: "user",
        entityId: user.id,
        data: { selfService, retained: "orders, invoices (art. 2220 c.c.)" },
        actorId: selfService ? user.id : (opts.actor?.id ?? null),
        actorEmail: selfService ? placeholder : (opts.actor?.email ?? null),
        ip,
      },
      tx,
    );
  });
}

/** Antraege fuer die Verwaltung (nur Admin), neueste zuerst. */
export async function listGdprRequests(filter: { status?: GdprRequest["status"]; type?: GdprRequest["type"] } = {}): Promise<GdprRequest[]> {
  await requireAdmin();
  const f = parseInput(
    z.object({ status: z.enum(["pending", "completed", "rejected"]).optional(), type: z.enum(["export", "erasure"]).optional() }),
    filter,
  );
  const db = await getDb();
  const conditions = [f.status ? eq(gdprRequests.status, f.status) : undefined, f.type ? eq(gdprRequests.type, f.type) : undefined];
  return db
    .select()
    .from(gdprRequests)
    .where(and(...conditions))
    .orderBy(desc(gdprRequests.createdAt))
    .limit(500);
}

/** Lehnt einen offenen Antrag mit Begruendung ab (nur Admin), z. B. bei nicht nachgewiesener Identitaet. */
export async function rejectGdprRequest(requestId: string, note: string): Promise<void> {
  const actor = await requireAdmin();
  const id = parseInput(uuidSchema, requestId);
  const reason = parseInput(z.string().trim().min(3).max(1000), note);
  const db = await getDb();
  const updated = await db
    .update(gdprRequests)
    .set({ status: "rejected", note: reason, completedAt: new Date() })
    .where(and(eq(gdprRequests.id, id), eq(gdprRequests.status, "pending")))
    .returning({ id: gdprRequests.id });
  if (updated.length === 0) throw new DomainError("gdpr_request_not_found", "Offener Antrag nicht gefunden.");
  await writeAudit({
    action: "gdpr.request_rejected",
    entity: "gdpr_request",
    entityId: id,
    actorId: actor.id,
    actorEmail: actor.email,
    ip: await currentIpOrNull(),
  });
}
