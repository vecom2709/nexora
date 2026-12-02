import { and, eq, notInArray, type SQL } from "drizzle-orm";
import { products } from "@/db/schema";
import type { ApprovalState, ComplianceStatus } from "@/server/contracts";

/**
 * Sichtbarkeit im Shop (NEXORA 1.0): Ein Produkt erscheint nur und ist nur kaufbar, wenn es
 * - veroeffentlicht ist (status "active"),
 * - die GPSR-/Compliance-Pruefung bestanden hat (complianceStatus "ok") und
 * - nicht auf eine Freigabe wartet oder abgelehnt wurde (approvalState nicht "pending"/"rejected").
 *
 * Dieselbe Regel gilt in Katalogabfragen, Bestandsreservierung und Kasse (dort als eigene Kopie in
 * src/server/checkout/visibility.ts, weil das Checkout-Modul nur ueber den Vertrag auf den Katalog zugreift;
 * ein Test stellt sicher, dass beide Fassungen gleich entscheiden).
 */
export const SHOP_HIDDEN_APPROVAL_STATES = ["pending", "rejected"] as const satisfies readonly ApprovalState[];

export type ShopVisibilityFields = {
  status: string;
  complianceStatus: ComplianceStatus | string;
  approvalState: ApprovalState | string;
};

export function isShopVisible(product: ShopVisibilityFields): boolean {
  return (
    product.status === "active" &&
    product.complianceStatus === "ok" &&
    !(SHOP_HIDDEN_APPROVAL_STATES as readonly string[]).includes(product.approvalState)
  );
}

/** SQL-Bedingung zu isShopVisible fuer Abfragen auf der Tabelle products (nutzt die Status-/Compliance-/Freigabe-Indizes). */
export function shopVisibleCondition(): SQL {
  const condition = and(
    eq(products.status, "active"),
    eq(products.complianceStatus, "ok"),
    notInArray(products.approvalState, [...SHOP_HIDDEN_APPROVAL_STATES]),
  );
  if (!condition) throw new Error("Sichtbarkeitsbedingung konnte nicht gebildet werden");
  return condition;
}
