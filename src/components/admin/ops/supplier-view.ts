/** Anzeigehilfen fuer Lieferanten (reine Funktionen, ohne Server-Abhaengigkeiten). */

export type AdapterInfo = { key: string; capabilities: { catalog: boolean; orders: boolean; tracking: boolean } };

/** Adapter-Schluessel, die das Modul selbst mitbringt und die nicht als "API-Adapter" waehlbar sind. */
const BUILTIN_KEYS = new Set(["csv_feed", "xml_feed", "email", "manual"]);

/** Adapter, die fuer den Typ "API-Adapter" zur Auswahl stehen. */
export function selectableAdapters(adapters: readonly AdapterInfo[]): { key: string; label: string }[] {
  return adapters
    .filter((adapter) => !BUILTIN_KEYS.has(adapter.key))
    .map((adapter) => {
      const abilities = [adapter.capabilities.catalog ? "Katalog" : null, adapter.capabilities.orders ? "Bestellungen" : null, adapter.capabilities.tracking ? "Sendungsdaten" : null]
        .filter((entry): entry is string => entry !== null)
        .join(", ");
      return { key: adapter.key, label: abilities ? `${adapter.key} (${abilities})` : adapter.key };
    });
}

export type OrderChannelKey = "api" | "email" | "manual";

export const ORDER_CHANNEL_LABELS: Record<OrderChannelKey, string> = {
  api: "API-Adapter",
  email: "E-Mail mit CSV-Anhang",
  manual: "Manuell",
};

/**
 * Weg, auf dem Bestellungen an den Lieferanten gehen - gleiche Regel wie im Lieferantenmodul:
 * API-Adapter mit Bestellfaehigkeit, sonst E-Mail (wenn eine Bestelladresse hinterlegt ist), sonst manuell.
 */
export function orderChannelOf(
  supplier: { type: string; adapter: string | null; orderEmail: string | null },
  adapters: readonly AdapterInfo[],
): OrderChannelKey {
  if (supplier.type === "api" && supplier.adapter) {
    const adapter = adapters.find((entry) => entry.key === supplier.adapter);
    if (adapter?.capabilities.orders) return "api";
  }
  return supplier.orderEmail && supplier.orderEmail.trim() !== "" ? "email" : "manual";
}

/** true, wenn fuer den Lieferanten ein Katalog abgerufen werden kann (Feed mit URL bzw. Adapter mit Katalog). */
export function hasCatalogSource(
  supplier: { type: string; adapter: string | null; feedUrl: string | null },
  adapters: readonly AdapterInfo[],
): boolean {
  if (supplier.type === "csv_feed" || supplier.type === "xml_feed") return Boolean(supplier.feedUrl);
  if (supplier.type === "api" && supplier.adapter) return adapters.find((entry) => entry.key === supplier.adapter)?.capabilities.catalog === true;
  return false;
}
