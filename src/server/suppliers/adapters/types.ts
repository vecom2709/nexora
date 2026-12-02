import "server-only";
import type { DbOrTx } from "@/db";
import type { AddressSnapshot, suppliers } from "@/db/schema";
import type { Locale } from "@/lib/countries";
import { DomainError } from "@/server/contracts";

export type SupplierRow = typeof suppliers.$inferSelect;

/** Ein Artikel aus dem Lieferantenkatalog nach der Feldzuordnung. null = im Feed nicht geliefert. */
export type FeedItem = {
  supplierSku: string;
  name: string | null;
  description: string | null;
  /** Einkaufspreis netto in Cent. */
  costCents: number | null;
  stock: number | null;
  ean: string | null;
  imageUrl: string | null;
  weightGrams: number | null;
  brand: string | null;
  category: string | null;
};

/** Ergebnis je Feed-Zeile; fehlerhafte Zeilen brechen den Import nicht ab. */
export type FeedRowResult =
  | { ok: true; line: number; raw: Record<string, string>; item: FeedItem }
  | { ok: false; line: number; raw: Record<string, string>; error: string; supplierSku: string | null };

export type CatalogResult = {
  /** Erkannte Spalten (CSV-Kopfzeile bzw. XML-Pfade). */
  columns: string[];
  rows: FeedRowResult[];
  /** XML: verwendeter (ggf. automatisch erkannter) Pfad zum Artikel-Knoten. */
  itemPath?: string;
};

export type PurchaseOrderPayload = {
  id: string;
  /** Eindeutige PO-Nummer; eignet sich als Idempotenzschluessel gegenueber dem Lieferanten. */
  number: string;
  supplierReference: string | null;
  createdAt: Date;
  currency: string;
  /** Lieferadresse des Endkunden (Dropshipping). */
  shippingAddress: AddressSnapshot;
  items: { supplierSku: string; name: string; quantity: number; unitCostCents: number }[];
  costCents: number;
};

export type SubmitOrderResult =
  | { status: "sent"; supplierReference?: string | null; shippingCostCents?: number | null }
  /** Keine automatische Uebermittlung: die PO bleibt offen und wird in der Verwaltung bearbeitet. */
  | { status: "awaiting_manual" };

export type TrackingUpdate = {
  carrier?: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  shippedAt?: Date;
};

export type SupplierContext = {
  supplier: SupplierRow;
  /** Entschluesselte Zugangsdaten (nur im Speicher, nie protokollieren). */
  credentials: Record<string, string> | null;
  /** Standardsprache des Shops (fuer Nachrichten an den Lieferanten). */
  defaultLocale: Locale;
  /** Gesetzt, wenn der Adapter innerhalb einer laufenden Transaktion aufgerufen wird. */
  tx?: DbOrTx;
};

/**
 * Schnittstelle fuer Lieferantenanbindungen. Ein Adapter muss nicht jede Faehigkeit bieten;
 * `capabilities` sagt, welche Methoden nutzbar sind. Nicht unterstuetzte Methoden werfen
 * DomainError("adapter_unsupported").
 */
export interface SupplierAdapter {
  readonly key: string;
  /** availability: Adapter bietet checkAvailability (optional, damit bestehende Adapter unveraendert gelten). */
  readonly capabilities: { catalog: boolean; orders: boolean; tracking: boolean; availability?: boolean };
  /**
   * true = submitOrder schreibt nur in die eigene Datenbank (z. B. Job einreihen) und laeuft
   * in derselben Transaktion wie die Statusaenderung der PO. false = externer Aufruf.
   */
  readonly submitInTransaction?: boolean;
  fetchCatalog(ctx: SupplierContext): Promise<CatalogResult>;
  submitOrder(ctx: SupplierContext, po: PurchaseOrderPayload): Promise<SubmitOrderResult>;
  fetchTracking(ctx: SupplierContext, po: PurchaseOrderPayload): Promise<TrackingUpdate[]>;
  /**
   * Optional (capabilities.availability): aktueller Bestand und Einkaufspreis je Artikel direkt beim Lieferanten,
   * vor jeder Lieferantenbestellung (Control Center, fetchSupplierAvailability). null = vom Lieferanten nicht
   * gemeldet. Ohne diese Methode gilt der letzte Feedstand samt Alter.
   */
  checkAvailability?(ctx: SupplierContext, items: AvailabilityRequestItem[]): Promise<AvailabilityResult[]>;
}

export type AvailabilityRequestItem = { supplierSku: string; quantity: number };
export type AvailabilityResult = { supplierSku: string; stock: number | null; unitCostCents: number | null };

const registry = new Map<string, SupplierAdapter>();

/** Registriert einen Adapter unter seinem Schluessel (ein bestehender Eintrag wird ersetzt). */
export function registerAdapter(adapter: SupplierAdapter): void {
  const key = adapter.key.trim();
  if (!/^[a-z0-9_.-]{1,64}$/.test(key)) {
    throw new DomainError("adapter_key_invalid", `Ungueltiger Adapter-Schluessel: "${adapter.key}"`);
  }
  registry.set(key, adapter);
}

export function hasAdapter(key: string): boolean {
  return registry.has(key);
}

export function getAdapter(key: string): SupplierAdapter {
  const adapter = registry.get(key);
  if (!adapter) throw new DomainError("adapter_not_found", `Kein Lieferanten-Adapter "${key}" registriert`, { key });
  return adapter;
}

export function listAdapters(): { key: string; capabilities: SupplierAdapter["capabilities"] }[] {
  return [...registry.values()].map((a) => ({ key: a.key, capabilities: { ...a.capabilities } }));
}

export function unsupported(adapterKey: string, operation: string): DomainError {
  return new DomainError("adapter_unsupported", `Adapter "${adapterKey}" unterstuetzt ${operation} nicht`, {
    adapter: adapterKey,
    operation,
  });
}
