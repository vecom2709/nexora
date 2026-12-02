import { adminErrorMessage, isKnownErrorCode } from "@/lib/ui/errors";

/** Deutsche Meldungen fuer Fehlercodes der Module suppliers, jobs und auth, die errors.json nicht kennt. */
const OPS_ERRORS: Record<string, string> = {
  validation_error: "Die Eingaben sind unvollständig oder ungültig.",
  supplier_not_found: "Der Lieferant wurde nicht gefunden.",
  supplier_code_taken: "Dieser Lieferantencode ist bereits vergeben.",
  supplier_not_saved: "Der Lieferant konnte nicht gespeichert werden.",
  supplier_credentials_invalid: "Die hinterlegten Zugangsdaten sind nicht lesbar. Bitte neu hinterlegen.",
  adapter_not_configured: "Für den Typ „API-Adapter“ muss ein Adapter ausgewählt werden.",
  adapter_not_found: "Der gewählte Adapter ist in dieser Installation nicht registriert.",
  adapter_unsupported: "Der Adapter des Lieferanten unterstützt diese Funktion nicht.",
  feed_not_configured: "Für diesen Lieferanten ist kein Datei-Feed eingerichtet.",
  feed_url_missing: "Es ist keine Feed-URL hinterlegt.",
  feed_url_invalid: "Die Feed-URL ist ungültig (nur http/https, ohne eingebettete Zugangsdaten).",
  feed_url_forbidden: "Die Feed-URL zeigt auf eine interne oder nicht erlaubte Adresse.",
  feed_host_unresolved: "Der Server des Feeds konnte nicht gefunden werden (DNS).",
  feed_fetch_failed: "Der Feed konnte nicht abgerufen werden.",
  feed_http_error: "Der Server des Feeds hat mit einem Fehler geantwortet.",
  feed_timeout: "Der Abruf des Feeds hat zu lange gedauert.",
  feed_too_large: "Der Feed bzw. die Datei ist zu groß.",
  feed_too_many_redirects: "Der Feed leitet zu oft weiter.",
  feed_empty: "Der Feed enthält keine Artikel.",
  feed_parse_error: "Der Feed konnte nicht gelesen werden (Format oder Trennzeichen prüfen).",
  feed_item_path_missing: "Im XML wurde kein Artikel-Knoten gefunden. Bitte den Artikel-Pfad angeben.",
  feed_mapping_missing: "Für diesen Lieferanten ist noch keine Feldzuordnung gespeichert.",
  feed_sync_running: "Für diesen Lieferanten läuft bereits ein Abgleich.",
  feed_sync_failed: "Der Abgleich ist fehlgeschlagen.",
  purchase_order_not_found: "Die Lieferantenbestellung wurde nicht gefunden.",
  purchase_order_cancelled: "Die Lieferantenbestellung ist storniert.",
  purchase_order_empty: "Die Lieferantenbestellung hat keine Positionen.",
  purchase_order_invalid_status: "Diese Aktion ist im aktuellen Status der Lieferantenbestellung nicht möglich.",
  purchase_order_not_cancellable:
    "Die Lieferantenbestellung kann nicht mehr storniert werden (bereits versendet oder inzwischen geändert).",
  purchase_order_manual_only: "Für diesen Lieferanten ist kein automatischer Bestellweg eingerichtet. Bitte von Hand bestellen und als manuell bestellt markieren.",
  order_not_paid: "Die zugehörige Bestellung ist nicht bezahlt.",
  shipment_not_saved: "Die Sendung konnte nicht gespeichert werden.",
  shipment_data_missing: "Bitte mindestens eine Sendungsnummer oder eine Tracking-URL angeben.",
  tracking_columns_missing:
    "Die Datei braucht eine Spalte mit der Bestellnummer (z. B. „po_number“) und eine Spalte mit Sendungsnummer oder Tracking-URL.",
  email_send_failed: "Die E-Mail an den Lieferanten konnte nicht gesendet werden.",
  email_sender_missing: "In den Einstellungen ist keine Absenderadresse hinterlegt.",
  email_recipient_invalid: "Die Empfängeradresse ist ungültig.",
  purchase_order_csv_unavailable: "Die Bestell-CSV konnte nicht erzeugt werden.",
  job_options_invalid: "Die Optionen des Jobs sind ungültig.",
  job_not_found: "Der Job wurde nicht gefunden.",
  job_not_retryable: "Ein laufender oder bereits erledigter Job kann nicht wiederholt werden.",
  job_type_unknown: "Unbekannter Jobtyp.",
  job_payload_invalid: "Die Nutzdaten des Jobs sind ungültig.",
  job_filter_invalid: "Ungültiger Filter.",
  user_not_found: "Der Benutzer wurde nicht gefunden.",
  last_admin: "Der letzte Administrator kann nicht entfernt, herabgestuft, deaktiviert oder gelöscht werden.",
  gdpr_request_not_found: "Der offene Antrag wurde nicht gefunden (bereits bearbeitet?).",
  gdpr_request_failed: "Der Antrag konnte nicht gespeichert werden.",
  csrf_failed: "Die Anfrage wurde aus Sicherheitsgründen abgelehnt. Bitte die Seite neu laden.",
  file_missing: "Bitte eine Datei auswählen.",
  file_too_large: "Die Datei ist zu groß.",
  file_type_invalid: "Dieser Dateityp wird nicht unterstützt.",
  self_action_forbidden: "Diese Aktion ist für das eigene Konto nicht möglich.",
};

/** Codes, bei denen die Detailmeldung des Moduls zusaetzlich hilft. */
const WITH_DETAIL = new Set([
  "validation_error",
  "feed_fetch_failed",
  "feed_http_error",
  "feed_parse_error",
  "feed_sync_failed",
  "email_send_failed",
  "feed_too_large",
  "file_too_large",
  "weak_password",
]);

/**
 * Fehlermeldung fuer ActionMessage (translate-Prop): bekannte Codes der UI-Grundlage zuerst,
 * dann die Codes dieses Bereichs, sonst die Meldung des Moduls.
 */
export function opsErrorMessage(code: string, message?: string): string {
  const detail = message && message !== code ? message : undefined;
  if (isKnownErrorCode(code) && code !== "internal") {
    const base = adminErrorMessage(code);
    return detail && WITH_DETAIL.has(code) ? `${base} ${detail}` : base;
  }
  const own = OPS_ERRORS[code];
  if (own) return detail && WITH_DETAIL.has(code) ? `${own} (${detail})` : own;
  return adminErrorMessage(code, message);
}
