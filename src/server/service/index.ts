import "server-only";
import type { ServiceModule } from "@/server/contracts";
import { registerRecurringTask } from "@/server/jobs";
import {
  addMessage,
  adminGetTicket,
  adminListTickets,
  assignTicket,
  autoCloseResolvedTickets,
  createTicket,
  getTicketForCustomer,
  listTicketsForUser,
  setTicketStatus,
} from "./tickets";
import { adminListReturnRequests, createReturnRequest, listReturnRequestsForUser, setReturnStatus } from "./returns";

/**
 * Kundenservice: Tickets (Nummernkreis T-JJJJ-NNNNNN, Statusautomat, Nachrichten, interne Notizen),
 * Retouren und Reklamationen (Nummernkreis R-JJJJ-NNNNNN), Benachrichtigungs-Mails, Kundenansichten.
 * Modulfunktionen pruefen keine Berechtigung - das tun die aufrufenden Server Actions / Route Handler.
 */

/* Vertragsfunktionen (ServiceModule) */
export {
  createTicket,
  addMessage,
  getTicketForCustomer,
  listTicketsForUser,
  adminListTickets,
  adminGetTicket,
  setTicketStatus,
  assignTicket,
  createReturnRequest,
  listReturnRequestsForUser,
  adminListReturnRequests,
  setReturnStatus,
};

/* Zusaetzliche Exporte */
export {
  AUTO_CLOSE_RESOLVED_DAYS,
  addCustomerReply,
  adminGetTicketDetail,
  adminListTicketsExtended,
  autoCloseResolvedTickets,
  findCustomerTicket,
  listServiceAgents,
  setTicketPriority,
  ticketStatusCounts,
  type AdminTicketQuery,
  type AdminTicketView,
  type TicketSummary,
} from "./tickets";
export {
  COMPLAINT_MONTHS,
  adminGetReturnRequest,
  adminListReturnRequestsExtended,
  computeReturnRefund,
  getReturnEligibility,
  getReturnEligibilityForVerifiedOrder,
  listReturnRequestsForOrder,
  refundReturnRequest,
  type AdminReturnDetail,
  type AdminReturnQuery,
  type ReturnEligibility,
  type ReturnRefundBreakdown,
  type ReturnableItem,
} from "./returns";
export {
  adminGetCustomer,
  adminListCustomers,
  buildOrderServiceInfo,
  countGuestOrders,
  findOrderIdByNumberAndEmail,
  getOrderServiceInfoForUser,
  getPreferredLocale,
  listPaymentStatusesForUser,
  setPreferredLocale,
  type CustomerDetail,
  type CustomerListItem,
  type OrderServiceInfo,
  type PaymentStatusView,
} from "./customers";
export {
  SERVICE_EMAIL_KINDS,
  SERVICE_EMAIL_TEMPLATE,
  queueServiceEmail,
  renderServiceNotification,
  serviceEmailAvailable,
  ticketLink,
  type RenderedServiceEmail,
  type ServiceEmailData,
  type ServiceEmailKind,
} from "./emails";
export * from "./states";

/* ------------------------------------------------------------------ */
/* Wiederkehrende Aufgabe: geloeste Tickets nach 14 Tagen schliessen   */
/* ------------------------------------------------------------------ */

const AUTO_CLOSE_INTERVAL_MS = 60 * 60 * 1000;
let lastAutoClose = 0;

/**
 * Laeuft ueber scheduleRecurring (jede Minute), arbeitet aber hoechstens stuendlich. Idempotent: das Update
 * betrifft nur Tickets im Status resolved, deren Loesung aelter als AUTO_CLOSE_RESOLVED_DAYS ist.
 */
registerRecurringTask("service.autoclose_resolved", async (now) => {
  if (now.getTime() - lastAutoClose < AUTO_CLOSE_INTERVAL_MS) return 0;
  lastAutoClose = now.getTime();
  return autoCloseResolvedTickets(now);
});

const _contract: ServiceModule = {
  createTicket,
  addMessage,
  getTicketForCustomer,
  listTicketsForUser,
  adminListTickets,
  adminGetTicket,
  setTicketStatus,
  assignTicket,
  createReturnRequest,
  listReturnRequestsForUser,
  adminListReturnRequests,
  setReturnStatus,
};
void _contract;
