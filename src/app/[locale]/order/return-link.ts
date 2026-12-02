import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import type { OrderView } from "@/server/contracts";

/**
 * Bestellstatus, fuer die eine Retoure beantragt werden kann. Gleiche Liste wie im Service-Modul
 * (src/server/service/returns.ts, RETURNABLE_ORDER_STATUSES); ob einzelne Positionen noch retournierbar
 * sind (Frist, bereits retourniert), prueft das Retourenformular selbst.
 */
const RETURNABLE_STATUSES: readonly string[] = ["paid", "processing", "shipped", "delivered", "partially_refunded"];

/**
 * Ziel des Links "Retoure beantragen" auf der Bestellseite (ohne Sprachpraefix) oder null, wenn die
 * Bestellung (noch) nicht retournierbar ist. Gaeste erreichen das Formular ueber Bestellnummer und
 * Zugriffstoken, angemeldete Besitzer ueber ihr Kundenkonto.
 */
export function returnRequestHref(
  order: Pick<OrderView, "id" | "number" | "status" | "paidAt">,
  access: { via: "owner" } | { via: "token"; token: string | null },
): string | null {
  if (order.paidAt === null || !RETURNABLE_STATUSES.includes(order.status)) return null;
  if (access.via === "owner") return ACCOUNT_ROUTES.returnNew(order.id);
  if (!access.token) return null;
  return `${ACCOUNT_ROUTES.guestReturns}?order=${encodeURIComponent(order.number)}&token=${encodeURIComponent(access.token)}`;
}
