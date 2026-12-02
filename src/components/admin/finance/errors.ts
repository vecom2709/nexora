import { adminErrorMessage } from "@/lib/ui/errors";

/**
 * Deutsche Meldungen fuer die Fehlercodes der Buchhaltungs-, Steuer-, Einstellungs- und Kontofunktionen.
 * Codes, die hier fehlen, laufen ueber die allgemeinen Verwaltungstexte (adminErrorMessage).
 */
const MESSAGES: Record<string, string> = {
  expense_not_found: "Die Ausgabe wurde nicht gefunden. Möglicherweise wurde sie inzwischen gelöscht.",
  expense_total_mismatch: "Der Gesamtbetrag muss der Summe aus Netto und IVA entsprechen.",
  expense_insert_failed: "Die Ausgabe konnte nicht gespeichert werden. Bitte versuchen Sie es erneut.",
  invoice_not_found: "Das Dokument wurde nicht gefunden.",
  fatturapa_not_applicable: "Für dieses Dokument ist kein FatturaPA-XML und keine Übermittlung an das SdI vorgesehen.",
  fatturapa_already_transmitted:
    "Das XML wurde bereits exportiert oder übermittelt. Neu erzeugen lässt es sich nur, solange es noch nicht exportiert ist oder nachdem das SdI es abgelehnt hat.",
  fatturapa_missing: "Für dieses Dokument liegt noch kein FatturaPA-XML vor. Bitte erzeugen Sie es zuerst.",
  fatturapa_progressive_exhausted: "Der Zähler für FatturaPA-Dateinamen ist ausgeschöpft. Bitte wenden Sie sich an die technische Betreuung.",
  company_profile_incomplete:
    "Die Unternehmensdaten sind für eine elektronische Rechnung unvollständig. Bitte ergänzen Sie sie unter Einstellungen → Unternehmen (Firmenname, Partita IVA, Anschrift).",
  customer_fiscal_data_incomplete:
    "Die Steuerdaten des Kunden reichen für eine elektronische Rechnung nicht aus (Anschrift, Partita IVA bzw. Codice Fiscale).",
  invalid_period: "Das Startdatum liegt nach dem Enddatum.",
  country_not_supported: "Dieses Land ist kein EU-Mitgliedstaat und kann hier nicht verwendet werden.",
  invalid_totp: "Der Code ist nicht korrekt. Bitte geben Sie den aktuellen sechsstelligen Code aus der App ein.",
  totp_already_enabled: "Die Zwei-Faktor-Anmeldung ist bereits aktiviert.",
  totp_not_pending: "Es wurde keine Einrichtung begonnen. Bitte starten Sie die Einrichtung erneut.",
  totp_not_enabled: "Die Zwei-Faktor-Anmeldung ist nicht aktiviert.",
  invalid_credentials: "Das Passwort ist nicht korrekt.",
  email_sender_missing: "Es ist kein Absender hinterlegt: SMTP_FROM in der .env bzw. die E-Mail-Adresse des Unternehmens fehlt.",
  email_recipient_invalid:
    "Es gibt keinen gültigen Empfänger. Bitte hinterlegen Sie unter Einstellungen → Shop eine Support-E-Mail-Adresse.",
  email_message_invalid: "Die Nachricht konnte nicht erstellt werden.",
  stripe_live_not_confirmed: "Ein Live-Schlüssel ist hinterlegt, aber nicht freigegeben (STRIPE_LIVE_MODE_CONFIRMED).",
  csrf_failed: "Die Anfrage stammt nicht von dieser Verwaltung und wurde abgelehnt.",
  session_not_found: "Diese Sitzung existiert nicht mehr.",
  regime_change_unconfirmed: "Bitte bestätigen Sie den Wechsel des Steuerregimes ausdrücklich.",
};

/** Codes, bei denen die Meldung des Moduls (deutsch, konkret) mehr hilft als ein fester Text. */
const PREFER_MODULE_MESSAGE = new Set(["weak_password", "email_send_failed"]);

/** Feldnamen, die die Stammdatenpruefung der FatturaPA als fehlend meldet. */
const FIELD_LABELS: Record<string, string> = {
  "company.vatNumber": "Partita IVA (11 Ziffern)",
  "company.legalName": "Firmenname",
  "company.address.line1": "Straße und Hausnummer",
  "company.address.postalCode": "CAP (5 Ziffern)",
  "company.address.city": "Ort",
  "company.address.country": "Land des Unternehmens (muss Italien sein)",
  "customer.address.country": "Land des Kunden",
  "customer.name": "Name bzw. Firma des Kunden",
  "customer.address.line1": "Anschrift des Kunden",
  "customer.address.city": "Ort des Kunden",
  "customer.address.postalCode": "CAP des Kunden (5 Ziffern)",
  "customer.vatNumber|codiceFiscale": "Partita IVA oder Codice Fiscale des Kunden",
};

/** "Stammdaten unvollstaendig: company.vatNumber, company.address.city" -> lesbare Liste der fehlenden Angaben. */
export function missingFieldsFromMessage(message: string | undefined): string[] {
  if (!message) return [];
  const separator = message.indexOf(": ");
  if (separator === -1) return [];
  return message
    .slice(separator + 2)
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part in FIELD_LABELS)
    .map((part) => FIELD_LABELS[part] ?? part);
}

export function financeErrorMessage(code: string, message?: string): string {
  if (PREFER_MODULE_MESSAGE.has(code) && message && message !== code) return message;
  if (code === "company_profile_incomplete" || code === "customer_fiscal_data_incomplete") {
    const missing = missingFieldsFromMessage(message);
    const base = MESSAGES[code] ?? "";
    return missing.length > 0 ? `${base} Es fehlt: ${missing.join(", ")}.` : base;
  }
  return MESSAGES[code] ?? adminErrorMessage(code, message);
}
