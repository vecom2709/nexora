import "server-only";
import { and, asc, eq, inArray, isNotNull, notExists } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { orders, purchaseOrderItems, purchaseOrders, shipments, suppliers } from "@/db/schema";
import { DomainError } from "@/server/contracts";
import { enqueueJob } from "@/server/jobs";
import { onShipmentRecorded } from "@/server/orders";
import { getSettings } from "@/server/settings";
import { getAdapter, hasAdapter } from "./adapters";
import { parseCsvRecords } from "./feed/parse";
import { markSentInTx } from "./purchase-orders";
import { decryptCredentials, errorMessage, loadSupplier, parseInput, uuidSchema } from "./shared";
import { buildTrackingUrl, carrierLabel } from "./tracking";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => {
    if (v === null) return true;
    try {
      const u = new URL(v);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }, "Tracking-URL muss mit http:// oder https:// beginnen");

const recordShipmentSchema = z.object({
  purchaseOrderId: uuidSchema,
  carrier: optionalText(100),
  trackingNumber: optionalText(100),
  trackingUrl: httpUrl,
  shippedAt: z.date().optional(),
});

export type RecordShipmentInput = {
  purchaseOrderId: string;
  carrier?: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  shippedAt?: Date;
};

async function recordShipmentInternal(input: RecordShipmentInput): Promise<{ shipmentId: string; created: boolean }> {
  const data = parseInput(recordShipmentSchema, input);
  const db = await getDb();
  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ po: purchaseOrders, supplier: suppliers })
      .from(purchaseOrders)
      .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
      .where(eq(purchaseOrders.id, data.purchaseOrderId))
      .limit(1);
    if (!row) {
      throw new DomainError("purchase_order_not_found", `Lieferantenbestellung ${data.purchaseOrderId} nicht gefunden`, {
        purchaseOrderId: data.purchaseOrderId,
      });
    }
    const { po, supplier } = row;
    if (po.status === "cancelled") {
      throw new DomainError("purchase_order_cancelled", `Lieferantenbestellung ${po.number} ist storniert`, { purchaseOrderId: po.id });
    }

    // Idempotenz: dieselbe Sendungsnummer (bzw. eine Sendung ohne Nummer) wird je PO nur einmal erfasst.
    const existing = await tx
      .select({ id: shipments.id, trackingNumber: shipments.trackingNumber })
      .from(shipments)
      .where(eq(shipments.purchaseOrderId, po.id))
      .orderBy(asc(shipments.createdAt));
    // Vergleich ohne Leerzeichen und Gross-/Kleinschreibung ("JD01 23" = "jd0123").
    const key = (n: string) => n.replace(/\s+/g, "").toLowerCase();
    const wanted = data.trackingNumber ? key(data.trackingNumber) : null;
    const same = wanted
      ? existing.find((s) => s.trackingNumber !== null && key(s.trackingNumber) === wanted)
      : data.trackingUrl
        ? undefined
        : existing[0];
    if (same) return { shipmentId: same.id, orderId: po.orderId, created: false };

    const carrier = carrierLabel(data.carrier);
    const [shipment] = await tx
      .insert(shipments)
      .values({
        orderId: po.orderId,
        purchaseOrderId: po.id,
        carrier,
        trackingNumber: data.trackingNumber,
        trackingUrl: data.trackingUrl ?? buildTrackingUrl(carrier, data.trackingNumber),
        ...(data.shippedAt ? { shippedAt: data.shippedAt } : {}),
      })
      .returning({ id: shipments.id });
    if (!shipment) throw new DomainError("shipment_not_saved", "Sendung konnte nicht gespeichert werden");

    // Wurde die PO nie als gesendet markiert (manuelle Abwicklung), wird das hier nachgeholt -
    // damit sind die Lieferantenkosten in jedem Fall verbucht.
    if (po.status === "pending" || po.status === "failed") await markSentInTx(tx, po, supplier, "manual");
    if (po.status !== "delivered") {
      await tx.update(purchaseOrders).set({ status: "shipped", updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id));
    }
    return { shipmentId: shipment.id, orderId: po.orderId, created: true };
  });
  // Nach dem Commit: orders setzt den Bestellstatus und reiht die Versandmail ein (dort idempotent).
  await onShipmentRecorded(result.orderId, result.shipmentId);
  return { shipmentId: result.shipmentId, created: result.created };
}

/** Sendungsdaten erfassen: shipments-Zeile, PO-Status shipped, danach orders.onShipmentRecorded. */
export async function recordShipment(input: RecordShipmentInput): Promise<{ shipmentId: string }> {
  const { shipmentId } = await recordShipmentInternal(input);
  return { shipmentId };
}

/* ------------------------------------------------------------------ */
/* Tracking-Import per CSV                                             */
/* ------------------------------------------------------------------ */

const COLUMN_ALIASES = {
  reference: [
    "po", "ponumber", "pono", "purchaseorder", "purchaseordernumber", "ordernumber", "orderno", "orderid", "order", "orderreference",
    "reference", "ref", "customerreference", "yourreference", "bestellnummer", "bestellung", "auftragsnummer", "referenz",
    "ordine", "numeroordine", "riferimento", "rif", "supplierreference", "supplierorder", "supplierordernumber",
  ],
  carrier: ["carrier", "courier", "shippingcompany", "shipper", "shippingcarrier", "corriere", "vettore", "versanddienst", "paketdienst", "spediteur", "transporteur"],
  tracking: [
    "tracking", "trackingnumber", "trackingno", "trackingcode", "trackingid", "trackandtrace", "awb", "waybill", "parcelnumber",
    "sendungsnummer", "paketnummer", "letteradivettura", "ldv", "numerospedizione", "codicetracking", "numerotracking", "numerosuivi",
  ],
  url: ["trackingurl", "trackinglink", "url", "link", "trackurl"],
  shippedAt: ["shippedat", "shipdate", "shippingdate", "shipped", "dispatchdate", "date", "versanddatum", "datum", "dataspedizione", "data"],
} as const;

function squashHeader(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function findColumn(columns: string[], aliases: readonly string[]): string | null {
  for (const alias of aliases) {
    const hit = columns.find((c) => squashHeader(c) === alias);
    if (hit !== undefined) return hit;
  }
  return null;
}

/** "2026-11-30", "2026-11-30 14:05", "30/11/2026", "30.11.2026" -> Datum; sonst null. */
function parseShipDate(value: string): Date | null {
  const v = value.trim();
  if (v === "") return null;
  const eu = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(v);
  if (eu) {
    const [, d, m, y] = eu;
    const day = Number(d);
    const month = Number(m);
    const date = new Date(Date.UTC(Number(y), month - 1, day, 12));
    return date.getUTCDate() === day && date.getUTCMonth() === month - 1 ? date : null;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) {
    const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T12:00:00Z` : v.replace(" ", "T"));
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

export type TrackingImportReport = {
  /** Erkannte Spaltenzuordnung (Dateispalte je Feld). */
  columns: { reference: string; carrier: string | null; tracking: string | null; url: string | null; shippedAt: string | null };
  rows: number;
  created: number;
  /** Bereits erfasste Sendungen (gleiche Nummer), nicht erneut angelegt. */
  duplicates: number;
  errors: { line: number; message: string }[];
  shipments: { line: number; purchaseOrderId: string; purchaseOrderNumber: string; shipmentId: string }[];
};

/**
 * Importiert Sendungsdaten eines Lieferanten aus CSV. Die Zuordnung erfolgt ueber die PO-Nummer
 * oder die Auftragsnummer des Lieferanten (supplierReference); Spaltennamen werden flexibel erkannt.
 */
export async function importTrackingCsv(supplierId: string, text: string): Promise<TrackingImportReport> {
  const supplier = await loadSupplier(supplierId);
  const content = parseInput(z.string().min(1).max(10_000_000), text);
  const parsed = parseCsvRecords(content);
  const refColumn = findColumn(parsed.columns, COLUMN_ALIASES.reference);
  const trackingColumn = findColumn(parsed.columns, COLUMN_ALIASES.tracking);
  const urlColumn = findColumn(parsed.columns, COLUMN_ALIASES.url);
  const carrierColumn = findColumn(parsed.columns, COLUMN_ALIASES.carrier);
  const dateColumn = findColumn(parsed.columns, COLUMN_ALIASES.shippedAt);
  if (!refColumn || (!trackingColumn && !urlColumn)) {
    throw new DomainError(
      "tracking_columns_missing",
      "Die Datei braucht eine Spalte mit der Bestellnummer (z. B. \"po_number\") und eine Spalte mit Sendungsnummer oder Tracking-URL",
      { columns: parsed.columns },
    );
  }

  const db = await getDb();
  const pos = await db
    .select({ id: purchaseOrders.id, number: purchaseOrders.number, supplierReference: purchaseOrders.supplierReference, status: purchaseOrders.status })
    .from(purchaseOrders)
    .where(eq(purchaseOrders.supplierId, supplier.id));
  const byKey = new Map<string, (typeof pos)[number]>();
  for (const po of pos) {
    if (po.supplierReference && po.supplierReference.trim() !== "") byKey.set(po.supplierReference.trim().toLowerCase(), po);
  }
  // PO-Nummern haben Vorrang vor gleichlautenden Lieferantenreferenzen.
  for (const po of pos) byKey.set(po.number.trim().toLowerCase(), po);

  const report: TrackingImportReport = {
    columns: { reference: refColumn, carrier: carrierColumn, tracking: trackingColumn, url: urlColumn, shippedAt: dateColumn },
    rows: 0,
    created: 0,
    duplicates: 0,
    errors: [],
    shipments: [],
  };
  for (const record of parsed.records) {
    report.rows++;
    if (record.error !== undefined) {
      report.errors.push({ line: record.line, message: record.error });
      continue;
    }
    const value = (column: string | null) => (column ? (record.values[column] ?? "").trim() : "");
    const reference = value(refColumn);
    const trackingNumber = value(trackingColumn);
    const trackingUrl = value(urlColumn);
    if (reference === "") {
      report.errors.push({ line: record.line, message: "Bestellnummer fehlt" });
      continue;
    }
    if (trackingNumber === "" && trackingUrl === "") {
      report.errors.push({ line: record.line, message: `${reference}: weder Sendungsnummer noch Tracking-URL angegeben` });
      continue;
    }
    const po = byKey.get(reference.toLowerCase());
    if (!po) {
      report.errors.push({ line: record.line, message: `${reference}: keine Lieferantenbestellung dieses Lieferanten gefunden` });
      continue;
    }
    try {
      const { shipmentId, created } = await recordShipmentInternal({
        purchaseOrderId: po.id,
        carrier: value(carrierColumn) || null,
        trackingNumber: trackingNumber || null,
        trackingUrl: trackingUrl || null,
        shippedAt: parseShipDate(value(dateColumn)) ?? undefined,
      });
      if (created) {
        report.created++;
        report.shipments.push({ line: record.line, purchaseOrderId: po.id, purchaseOrderNumber: po.number, shipmentId });
      } else {
        report.duplicates++;
      }
    } catch (e) {
      report.errors.push({ line: record.line, message: `${reference}: ${errorMessage(e)}` });
    }
  }
  return report;
}

/**
 * Fragt Sendungsdaten einer PO beim API-Adapter des Lieferanten ab und erfasst neue Sendungen.
 * Gibt die Zahl neu erfasster Sendungen zurueck (0, wenn der Lieferant keinen Tracking-Abruf bietet).
 */
export async function pollPurchaseOrderTracking(purchaseOrderId: string): Promise<number> {
  const id = parseInput(uuidSchema, purchaseOrderId);
  const db = await getDb();
  const [row] = await db
    .select({ po: purchaseOrders, supplier: suppliers, shippingAddress: orders.shippingAddress, currency: orders.currency })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
    .innerJoin(orders, eq(purchaseOrders.orderId, orders.id))
    .where(eq(purchaseOrders.id, id))
    .limit(1);
  if (!row) throw new DomainError("purchase_order_not_found", `Lieferantenbestellung ${id} nicht gefunden`, { purchaseOrderId: id });
  const { po, supplier } = row;
  if (supplier.type !== "api" || !supplier.adapter) return 0;
  const adapter = getAdapter(supplier.adapter);
  if (!adapter.capabilities.tracking) return 0;
  if (po.status !== "sent" && po.status !== "confirmed" && po.status !== "shipped") return 0;
  const items = await db
    .select({
      supplierSku: purchaseOrderItems.supplierSku,
      name: purchaseOrderItems.name,
      quantity: purchaseOrderItems.quantity,
      unitCostCents: purchaseOrderItems.unitCostCents,
    })
    .from(purchaseOrderItems)
    .where(and(eq(purchaseOrderItems.purchaseOrderId, po.id)));
  const settings = await getSettings();
  const updates = await adapter.fetchTracking(
    { supplier, credentials: decryptCredentials(supplier), defaultLocale: settings.shop.defaultLocale },
    {
      id: po.id,
      number: po.number,
      supplierReference: po.supplierReference,
      createdAt: po.createdAt,
      currency: row.currency,
      shippingAddress: row.shippingAddress,
      items,
      costCents: po.costCents,
    },
  );
  let created = 0;
  for (const u of updates) {
    if (!u.trackingNumber && !u.trackingUrl) continue;
    const result = await recordShipmentInternal({
      purchaseOrderId: po.id,
      carrier: u.carrier ?? null,
      trackingNumber: u.trackingNumber ?? null,
      trackingUrl: u.trackingUrl ?? null,
      shippedAt: u.shippedAt,
    });
    if (result.created) created++;
  }
  return created;
}

/** Abstand zwischen zwei Tracking-Abrufen derselben Lieferantenbestellung. */
export const TRACKING_POLL_INTERVAL_MINUTES = 60;
/** Nach dieser Zeit ohne Sendung wird nicht mehr automatisch abgefragt (manuell weiterhin moeglich). */
export const TRACKING_POLL_MAX_AGE_DAYS = 45;

/**
 * Reiht fuer per API uebermittelte Lieferantenbestellungen ohne Sendung den Tracking-Abruf ein
 * (Job supplier.poll_tracking). Hoechstens ein Abruf je PO und Zeitfenster (dedupeKey).
 * Gibt die Zahl der betroffenen Lieferantenbestellungen zurueck.
 */
export async function enqueueDueTrackingPolls(now: Date = new Date()): Promise<number> {
  const db = await getDb();
  const sentAfter = new Date(now.getTime() - TRACKING_POLL_MAX_AGE_DAYS * 24 * 60 * 60 * 1000);
  const hasShipment = db.select({ id: shipments.id }).from(shipments).where(eq(shipments.purchaseOrderId, purchaseOrders.id));
  const due = await db
    .select({ id: purchaseOrders.id, adapter: suppliers.adapter, sentAt: purchaseOrders.sentAt })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
    .where(
      and(
        inArray(purchaseOrders.status, ["sent", "confirmed"]),
        eq(purchaseOrders.sentVia, "api"),
        eq(suppliers.type, "api"),
        isNotNull(suppliers.adapter),
        notExists(hasShipment),
      ),
    )
    .limit(500);
  const window = Math.floor(now.getTime() / (TRACKING_POLL_INTERVAL_MINUTES * 60_000));
  let enqueued = 0;
  for (const po of due) {
    if (!po.adapter || !hasAdapter(po.adapter) || !getAdapter(po.adapter).capabilities.tracking) continue;
    if (po.sentAt && po.sentAt < sentAfter) continue;
    await enqueueJob("supplier.poll_tracking", { purchaseOrderId: po.id }, { dedupeKey: `supplier.poll_tracking:${po.id}:${window}`, maxAttempts: 3 });
    enqueued++;
  }
  return enqueued;
}
