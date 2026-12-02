import { DomainError } from "@/server/contracts";

export const ORDER_STATUSES = [
  "pending_payment",
  "paid",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
  "partially_refunded",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * Erlaubte Statusuebergaenge.
 * - cancelled -> paid: Zahlung trifft nach Stornierung wegen Zeitablauf ein und der Bestand ist noch reservierbar.
 * - refunded -> cancelled: Stornierung einer bezahlten Bestellung nach vollstaendiger Erstattung.
 * - partially_refunded bleibt bis zur Vollerstattung stehen; Versand/Zustellung stehen dann in shippedAt/deliveredAt.
 */
export const ORDER_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  pending_payment: ["paid", "cancelled"],
  paid: ["processing", "shipped", "partially_refunded", "refunded"],
  processing: ["shipped", "partially_refunded", "refunded"],
  shipped: ["delivered", "partially_refunded", "refunded"],
  delivered: ["partially_refunded", "refunded"],
  partially_refunded: ["refunded"],
  refunded: ["cancelled"],
  cancelled: ["paid"],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransition(from, to)) {
    throw new DomainError("invalid_transition", `Statuswechsel ${from} -> ${to} ist nicht erlaubt`, { from, to });
  }
}
