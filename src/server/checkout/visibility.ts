/**
 * Kaufbarkeit eines Produkts in Warenkorb und Kasse - dieselbe Regel wie die Shop-Sichtbarkeit des Katalogs
 * (src/server/catalog/visibility.ts): aktiv, Compliance "ok", keine offene oder abgelehnte Freigabe.
 * Eigene Kopie, weil das Checkout-Modul den Katalog nur ueber den Vertrag nutzt; checkout-visibility.test.ts
 * prueft, dass beide Fassungen gleich entscheiden.
 */
export function isPurchasableProduct(product: { status: string; complianceStatus: string; approvalState: string }): boolean {
  return product.status === "active" && product.complianceStatus === "ok" && product.approvalState !== "pending" && product.approvalState !== "rejected";
}
