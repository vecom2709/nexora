/**
 * Statusautomaten fuer Tickets und Retouren (reine Funktionen, auch im Client nutzbar).
 */
import type { ReturnStatus, TicketPriority, TicketStatus, TicketType } from "@/server/contracts";

export const TICKET_STATUSES = ["open", "waiting_customer", "waiting_staff", "resolved", "closed"] as const satisfies readonly TicketStatus[];
export const TICKET_TYPES = ["question", "complaint", "delivery", "return", "payment", "other"] as const satisfies readonly TicketType[];
export const TICKET_PRIORITIES = ["low", "normal", "high", "urgent"] as const satisfies readonly TicketPriority[];
export const TICKET_CHANNELS = ["web", "email", "chat", "whatsapp"] as const;
export const RETURN_STATUSES = ["requested", "approved", "rejected", "received", "refunded", "closed"] as const satisfies readonly ReturnStatus[];
export const RETURN_KINDS = ["return", "complaint"] as const;
/** Grundcodes einer Retoure/Reklamation (return_requests.reason). */
export const RETURN_REASONS = ["withdrawal", "defect", "damaged", "wrong_item", "not_as_described", "other"] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

/**
 * Erlaubte manuelle Statuswechsel eines Tickets (Verwaltung). Geschlossene Tickets kann nur die
 * Verwaltung wieder oeffnen; Kunden koennen auf geschlossene Tickets nicht mehr antworten (ticket_closed).
 */
export const TICKET_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  open: ["waiting_customer", "waiting_staff", "resolved", "closed"],
  waiting_customer: ["open", "waiting_staff", "resolved", "closed"],
  waiting_staff: ["open", "waiting_customer", "resolved", "closed"],
  resolved: ["open", "waiting_staff", "closed"],
  closed: ["open"],
};

export function canTicketTransition(from: TicketStatus, to: TicketStatus): boolean {
  return from === to || TICKET_TRANSITIONS[from].includes(to);
}

/**
 * Automatischer Status nach einer neuen Nachricht:
 * - Kunde schreibt -> waiting_staff (ein geloestes Ticket wird damit wieder geoeffnet),
 * - Mitarbeiter antwortet oeffentlich -> waiting_customer,
 * - interne Notiz, Assistent, System -> unveraendert.
 * Geschlossene Tickets aendern sich nie automatisch.
 */
export function statusAfterMessage(current: TicketStatus, authorType: "customer" | "staff" | "assistant" | "system", internal: boolean): TicketStatus {
  if (current === "closed" || internal) return current;
  if (authorType === "customer") return "waiting_staff";
  if (authorType === "staff") return "waiting_customer";
  return current;
}

/**
 * Retouren: requested -> approved | rejected | closed; approved -> received | rejected | closed;
 * received -> refunded | closed; refunded -> closed; rejected -> closed. closed ist endgueltig.
 */
export const RETURN_TRANSITIONS: Record<ReturnStatus, readonly ReturnStatus[]> = {
  requested: ["approved", "rejected", "closed"],
  approved: ["received", "rejected", "closed"],
  received: ["refunded", "closed"],
  refunded: ["closed"],
  rejected: ["closed"],
  closed: [],
};

export function canReturnTransition(from: ReturnStatus, to: ReturnStatus): boolean {
  return RETURN_TRANSITIONS[from].includes(to);
}

/**
 * Belegt eine Retoure Mengen (sie koennen nicht erneut beantragt werden)? Offene (requested, approved),
 * eingegangene und erstattete ja; abgelehnte nein. Geschlossene nur, wenn sie erstattet wurden: ein Antrag,
 * der ohne Erstattung geschlossen wurde (z. B. requested -> closed, rejected -> closed), gibt die Menge frei.
 */
export function returnBlocksQuantity(status: ReturnStatus, refundId: string | null): boolean {
  if (status === "rejected") return false;
  if (status === "closed") return refundId !== null;
  return true;
}

/**
 * Gilt eine Retoure als tatsaechlich zurueckgegeben (fuer die Frage "ganze Bestellung zurueck" und damit
 * die Erstattung des Restbetrags samt Versand)? Nur eingegangene oder erstattete Retouren sowie geschlossene
 * mit Erstattung. Nur beantragte/genehmigte Antraege zaehlen nicht: die Ware ist (noch) nicht da.
 */
export function returnCountsAsReturned(status: ReturnStatus, refundId: string | null): boolean {
  if (status === "received" || status === "refunded") return true;
  return status === "closed" && refundId !== null;
}

export function isTicketStatus(value: string): value is TicketStatus {
  return (TICKET_STATUSES as readonly string[]).includes(value);
}
export function isTicketType(value: string): value is TicketType {
  return (TICKET_TYPES as readonly string[]).includes(value);
}
export function isTicketPriority(value: string): value is TicketPriority {
  return (TICKET_PRIORITIES as readonly string[]).includes(value);
}
export function isReturnStatus(value: string): value is ReturnStatus {
  return (RETURN_STATUSES as readonly string[]).includes(value);
}
export function isReturnReason(value: string): value is ReturnReason {
  return (RETURN_REASONS as readonly string[]).includes(value);
}
