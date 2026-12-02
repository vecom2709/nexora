import "server-only";
import type { OrdersModule } from "@/server/contracts";
import { cancelUnpaidOrder, markDelivered, markOrderPaid, onRefundSucceeded, onShipmentRecorded, reevaluateShipmentState } from "./lifecycle";
import { nextNumber } from "./numbers";
import { getOrderByAccessToken, getOrderById, listOrdersForUser } from "./views";

export { cancelUnpaidOrder, markDelivered, markOrderPaid, onRefundSucceeded, onShipmentRecorded };
export { nextNumber };
export { getOrderByAccessToken, getOrderById, listOrdersForUser };
export { getOrderForUser, listOrdersForUserPaged } from "./views";
export type { OrderPage } from "./views";
export { CANCEL_REASON_SUPERSEDED } from "./lifecycle";
export { adminCancelOrder, CANCEL_REASON_TIMEOUT } from "./lifecycle";
/** Versandstand ohne neue Sendung neu bewerten (z. B. nach Stornierung der letzten offenen Lieferantenbestellung). */
export { reevaluateShipmentState };
export { adminGetOrder, adminListOrders, getDashboardStats, setInternalNote } from "./admin";
export type { AdminOrderDetail, AdminOrderListItem, AdminOrderListQuery, DashboardStats, OrderMargin } from "./admin";
export { assertTransition, canTransition, ORDER_STATUSES, ORDER_TRANSITIONS } from "./transitions";
export type { OrderStatus } from "./transitions";

const _contract: OrdersModule = {
  markOrderPaid,
  cancelUnpaidOrder,
  onShipmentRecorded,
  reevaluateShipmentState,
  markDelivered,
  onRefundSucceeded,
  getOrderByAccessToken,
  getOrderById,
  listOrdersForUser,
  nextNumber,
};
void _contract;
