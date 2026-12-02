/** Farbton eines Status; die Zuordnung zu Farben liegt in den Komponenten Badge/StatusBadge. */
export type Tone = "neutral" | "info" | "success" | "warning" | "danger" | "accent";

export type StatusKind =
  | "order"
  | "purchaseOrder"
  | "job"
  | "payment"
  | "refund"
  | "sdi"
  | "product"
  | "sync"
  | "email"
  | "gdpr";

type StatusMeta = { label: string; tone: Tone };

/** Deutsche Bezeichnungen (Verwaltung) und Farbtoene aller Status-Enums aus dem Schema. */
export const STATUS_META: Record<StatusKind, Record<string, StatusMeta>> = {
  order: {
    pending_payment: { label: "Zahlung offen", tone: "warning" },
    paid: { label: "Bezahlt", tone: "info" },
    processing: { label: "In Bearbeitung", tone: "info" },
    shipped: { label: "Versendet", tone: "accent" },
    delivered: { label: "Zugestellt", tone: "success" },
    cancelled: { label: "Storniert", tone: "danger" },
    refunded: { label: "Erstattet", tone: "neutral" },
    partially_refunded: { label: "Teilweise erstattet", tone: "warning" },
  },
  purchaseOrder: {
    pending: { label: "Offen", tone: "warning" },
    sent: { label: "Übermittelt", tone: "info" },
    confirmed: { label: "Bestätigt", tone: "info" },
    shipped: { label: "Versendet", tone: "accent" },
    delivered: { label: "Zugestellt", tone: "success" },
    cancelled: { label: "Storniert", tone: "neutral" },
    failed: { label: "Fehlgeschlagen", tone: "danger" },
  },
  job: {
    pending: { label: "Wartend", tone: "neutral" },
    running: { label: "Läuft", tone: "info" },
    done: { label: "Erledigt", tone: "success" },
    failed: { label: "Fehlgeschlagen, wird wiederholt", tone: "warning" },
    dead: { label: "Endgültig fehlgeschlagen", tone: "danger" },
  },
  payment: {
    pending: { label: "Ausstehend", tone: "warning" },
    succeeded: { label: "Erfolgreich", tone: "success" },
    failed: { label: "Fehlgeschlagen", tone: "danger" },
    refunded: { label: "Erstattet", tone: "neutral" },
    partially_refunded: { label: "Teilweise erstattet", tone: "warning" },
  },
  refund: {
    pending: { label: "Ausstehend", tone: "warning" },
    succeeded: { label: "Erstattet", tone: "success" },
    failed: { label: "Fehlgeschlagen", tone: "danger" },
  },
  sdi: {
    not_required: { label: "Nicht erforderlich", tone: "neutral" },
    pending: { label: "Ausstehend", tone: "warning" },
    exported: { label: "Exportiert", tone: "info" },
    sent: { label: "Gesendet", tone: "info" },
    delivered: { label: "Zugestellt", tone: "success" },
    rejected: { label: "Abgelehnt", tone: "danger" },
  },
  product: {
    draft: { label: "Entwurf", tone: "neutral" },
    active: { label: "Aktiv", tone: "success" },
    archived: { label: "Archiviert", tone: "neutral" },
  },
  sync: {
    running: { label: "Läuft", tone: "info" },
    succeeded: { label: "Erfolgreich", tone: "success" },
    failed: { label: "Fehlgeschlagen", tone: "danger" },
  },
  email: {
    queued: { label: "In Warteschlange", tone: "neutral" },
    sent: { label: "Gesendet", tone: "success" },
    failed: { label: "Fehlgeschlagen", tone: "danger" },
    logged_only: { label: "Nur protokolliert", tone: "info" },
  },
  gdpr: {
    pending: { label: "Offen", tone: "warning" },
    completed: { label: "Abgeschlossen", tone: "success" },
    rejected: { label: "Abgelehnt", tone: "danger" },
  },
};

/** Bezeichnung und Farbton; unbekannte Werte werden neutral mit dem Rohwert angezeigt. */
export function statusMeta(kind: StatusKind, status: string): StatusMeta {
  return STATUS_META[kind][status] ?? { label: status, tone: "neutral" };
}

/** Bestellstatus, die der Shop dem Kunden zeigt (Uebersetzung: Namensraum "common", status.order.<status>). */
export const SHOP_ORDER_STATUSES = [
  "pending_payment",
  "paid",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
  "partially_refunded",
] as const;
export type ShopOrderStatus = (typeof SHOP_ORDER_STATUSES)[number];

/** Uebersetzungsschluessel im Namensraum "common" oder null bei unbekanntem Status. */
export function shopOrderStatusKey(status: string): `status.order.${ShopOrderStatus}` | null {
  return (SHOP_ORDER_STATUSES as readonly string[]).includes(status)
    ? (`status.order.${status as ShopOrderStatus}` as const)
    : null;
}
