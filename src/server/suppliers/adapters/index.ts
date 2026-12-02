import "server-only";
import { DomainError } from "@/server/contracts";
import { csvFeedAdapter, xmlFeedAdapter } from "./feed-adapters";
import { emailOrderAdapter, manualOrderAdapter } from "./order-adapters";
import { getAdapter, hasAdapter, registerAdapter, type SupplierAdapter, type SupplierRow } from "./types";

export * from "./types";
export { csvFeedAdapter, xmlFeedAdapter, emailOrderAdapter, manualOrderAdapter };

export const BUILTIN_ADAPTER_KEYS = ["csv_feed", "xml_feed", "email", "manual"] as const;

for (const adapter of [csvFeedAdapter, xmlFeedAdapter, emailOrderAdapter, manualOrderAdapter]) {
  if (!hasAdapter(adapter.key)) registerAdapter(adapter);
}

function apiAdapter(supplier: SupplierRow): SupplierAdapter {
  if (!supplier.adapter) {
    throw new DomainError("adapter_not_configured", `Lieferant ${supplier.code}: Typ "api" ohne Adapter-Schluessel`, { supplierId: supplier.id });
  }
  return getAdapter(supplier.adapter);
}

/** Adapter fuer Katalog/Bestand eines Lieferanten; null, wenn der Lieferant keinen Feed hat (Typ manual). */
export function resolveCatalogAdapter(supplier: SupplierRow): SupplierAdapter | null {
  switch (supplier.type) {
    case "csv_feed":
      return getAdapter("csv_feed");
    case "xml_feed":
      return getAdapter("xml_feed");
    case "api": {
      const adapter = apiAdapter(supplier);
      return adapter.capabilities.catalog ? adapter : null;
    }
    default:
      return null;
  }
}

export type OrderChannel = { via: "api" | "email" | "manual"; adapter: SupplierAdapter };

/**
 * Uebermittlungsweg fuer Bestellungen: API-Adapter (Typ api mit Bestellfaehigkeit),
 * sonst E-Mail (wenn orderEmail gesetzt), sonst manuell.
 */
export function resolveOrderChannel(supplier: SupplierRow): OrderChannel {
  if (supplier.type === "api") {
    const adapter = apiAdapter(supplier);
    if (adapter.capabilities.orders) return { via: "api", adapter };
  }
  if (supplier.orderEmail && supplier.orderEmail.trim() !== "") return { via: "email", adapter: getAdapter("email") };
  return { via: "manual", adapter: getAdapter("manual") };
}
