/** Deutsche Bezeichnungen fuer technische Schluessel dieses Bereichs. */

export const JOB_TYPE_LABELS: Record<string, string> = {
  "invoice.issue": "Rechnung ausstellen",
  "invoice.credit_note": "Gutschrift ausstellen",
  "supplier.create_purchase_orders": "Lieferantenbestellungen anlegen",
  "supplier.send_purchase_order": "Lieferantenbestellung übermitteln",
  "supplier.sync_feed": "Lieferanten-Feed abgleichen",
  "supplier.poll_tracking": "Sendungsdaten abrufen",
  "payments.sync_fee": "Zahlungsgebühr abgleichen",
  "orders.cancel_unpaid": "Unbezahlte Bestellung stornieren",
  "email.send": "E-Mail senden",
  "maintenance.cleanup": "Aufräumen",
};

export function jobTypeLabel(type: string): string {
  return JOB_TYPE_LABELS[type] ?? type;
}

export const EMAIL_TEMPLATE_LABELS: Record<string, string> = {
  order_confirmation: "Bestellbestätigung",
  order_shipped: "Versandbestätigung",
  order_refunded: "Erstattung",
  order_cancelled: "Stornierung",
  invoice_available: "Rechnung verfügbar",
  password_reset: "Passwort zurücksetzen",
  email_verify: "E-Mail-Bestätigung",
  supplier_purchase_order: "Lieferantenbestellung",
  admin_alert: "Hinweis an die Verwaltung",
  service_notification: "Kundenservice",
  review_request: "Bewertungsanfrage",
  marketing_confirm: "Newsletter-Bestätigung",
  marketing_abandoned_cart: "Warenkorb-Erinnerung",
  staff_invite: "Einladung Verwaltung",
};

export function emailTemplateLabel(template: string): string {
  return EMAIL_TEMPLATE_LABELS[template] ?? template;
}

export const SENT_VIA_LABELS: Record<string, string> = {
  api: "API-Adapter",
  email: "E-Mail",
  manual: "Manuell",
};

export function sentViaLabel(via: string | null | undefined): string {
  if (!via) return "–";
  return SENT_VIA_LABELS[via] ?? via;
}

/**
 * Technische Stornogruende einer Lieferantenbestellung (gesetzt vom Lieferantenmodul, wenn die
 * Kundenbestellung vor der Uebermittlung geschlossen wurde). Freitext der Verwaltung bleibt unveraendert.
 */
export const PURCHASE_ORDER_CANCEL_REASON_LABELS: Record<string, string> = {
  order_cancelled: "Kundenbestellung wurde storniert",
  order_refunded: "Kundenbestellung wurde vollständig erstattet",
};

/** Lesbarer Stornogrund einer Lieferantenbestellung; null, wenn keiner hinterlegt ist. */
export function purchaseOrderCancelReasonLabel(reason: string | null | undefined): string | null {
  const value = reason?.trim();
  if (!value) return null;
  if (value in PURCHASE_ORDER_CANCEL_REASON_LABELS) return PURCHASE_ORDER_CANCEL_REASON_LABELS[value] ?? value;
  // Allgemeine Form "order_<status>" fuer Status, die hier (noch) nicht einzeln benannt sind.
  const match = /^order_([a-z_]+)$/.exec(value);
  if (match) return `Kundenbestellung im Status „${match[1]}“ geschlossen`;
  return value;
}

export const ROLE_LABELS: Record<string, string> = {
  customer: "Kunde",
  staff: "Mitarbeiter (Kundenservice)",
  admin: "Administrator",
  owner: "Eigentümer",
  support: "Kundenservice",
  accounting: "Buchhaltung",
  commercialista: "Commercialista",
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

export const GDPR_TYPE_LABELS: Record<string, string> = {
  export: "Datenauskunft",
  erasure: "Löschung",
};

/** Bekannte Objektarten des Audit-Logs (Filterauswahl); unbekannte werden mit ihrem Schluessel angezeigt. */
export const AUDIT_ENTITY_LABELS: Record<string, string> = {
  user: "Benutzer",
  order: "Bestellung",
  product: "Produkt",
  category: "Kategorie",
  supplier: "Lieferant",
  purchase_order: "Lieferantenbestellung",
  shipment: "Sendung",
  invoice: "Rechnung",
  refund: "Erstattung",
  discount: "Rabattcode",
  shipping_zone: "Versandzone",
  shipping_rate: "Versandtarif",
  expense: "Ausgabe",
  settings: "Einstellungen",
  job: "Job",
  gdpr_request: "DSGVO-Antrag",
};

export function auditEntityLabel(entity: string | null | undefined): string {
  if (!entity) return "–";
  return AUDIT_ENTITY_LABELS[entity] ?? entity;
}
