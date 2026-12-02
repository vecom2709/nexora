import "server-only";
import type { SuppliersModule } from "@/server/contracts";
import { enqueueDueFeedSyncs } from "./admin";
import { syncSupplierFeed } from "./feed/import";
import { buildPurchaseOrderCsv, createPurchaseOrdersForOrder, sendPurchaseOrder } from "./purchase-orders";
import { recordShipment } from "./shipments";

/**
 * Lieferantenmodul: Lieferantenverwaltung, Feed-Import (CSV/XML/API-Adapter),
 * Lieferantenbestellungen (PO) und Sendungen.
 */

// Vertragsfunktionen
export { createPurchaseOrdersForOrder, sendPurchaseOrder, recordShipment, syncSupplierFeed, enqueueDueFeedSyncs, buildPurchaseOrderCsv };

// Adapter-Schnittstelle und Registry
export {
  registerAdapter,
  getAdapter,
  hasAdapter,
  listAdapters,
  resolveCatalogAdapter,
  resolveOrderChannel,
  BUILTIN_ADAPTER_KEYS,
} from "./adapters";
export type {
  SupplierAdapter,
  SupplierContext,
  CatalogResult,
  FeedItem,
  FeedRowResult,
  PurchaseOrderPayload,
  SubmitOrderResult,
  TrackingUpdate,
  OrderChannel,
} from "./adapters";

// Feed-Import
export { importFeedFromText, testFeed, feedMappingSchema, buildShopSku } from "./feed/import";
export type { FeedTestResult, TestFeedInput, SyncStats } from "./feed/import";
export { computeSalePriceCents, roundToCharmPrice } from "./feed/pricing";
export { detectDelimiter } from "./feed/parse";
export type { FeedFormat } from "./feed/parse";
export { isBlockedAddress } from "./net/safe-fetch";

// Lieferantenbestellungen
export {
  markPurchaseOrderSentManually,
  markPurchaseOrderConfirmed,
  cancelPurchaseOrder,
  listPurchaseOrders,
  getPurchaseOrder,
} from "./purchase-orders";
export type { PurchaseOrderSummary, PurchaseOrderDetail, PurchaseOrderFilter, PurchaseOrderStatus } from "./purchase-orders";

// Sendungen
export { importTrackingCsv, pollPurchaseOrderTracking, enqueueDueTrackingPolls, TRACKING_POLL_INTERVAL_MINUTES } from "./shipments";
export type { TrackingImportReport, RecordShipmentInput } from "./shipments";
export { buildTrackingUrl, normalizeCarrier, carrierLabel, listSupportedCarriers } from "./tracking";
export type { CarrierKey } from "./tracking";

// Verwaltung
export {
  createSupplier,
  updateSupplier,
  listSuppliers,
  getSupplier,
  listSyncRuns,
  getSupplierStats,
  countOpenPurchaseOrders,
} from "./admin";
export type { SupplierView, CreateSupplierInput, UpdateSupplierInput, SyncRunView, SupplierStats } from "./admin";

const _contract: SuppliersModule = {
  createPurchaseOrdersForOrder,
  sendPurchaseOrder,
  recordShipment,
  syncSupplierFeed,
  enqueueDueFeedSyncs,
  buildPurchaseOrderCsv,
};
void _contract;
