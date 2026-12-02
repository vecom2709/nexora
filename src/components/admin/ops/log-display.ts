/** Anzeigehilfen fuer Audit-Log und Job-Liste (reine Funktionen). */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** Zusatzdaten eines Audit-Eintrags als Objekt mit mindestens einem Schluessel - sonst null. */
export function auditDataOf(value: unknown): Record<string, unknown> | null {
  return isRecord(value) && Object.keys(value).length > 0 ? value : null;
}

const MAX_JSON_LENGTH = 4000;

/** Zusatzdaten eines Audit-Eintrags als eingerueckter Text (gekuerzt). Die Daten sind beim Schreiben bereits maskiert. */
export function formatAuditData(data: Record<string, unknown>): string {
  let json: string;
  try {
    json = JSON.stringify(data, null, 2);
  } catch {
    return "(nicht darstellbar)";
  }
  return json.length > MAX_JSON_LENGTH ? `${json.slice(0, MAX_JSON_LENGTH)}\n… (gekürzt)` : json;
}

/**
 * Kurzbeschreibung der Nutzdaten eines Jobs. Bewusst nur ausgewaehlte Felder: Mail-Jobs enthalten
 * z. B. Links zum Zuruecksetzen des Passworts, die nicht in der Oberflaeche erscheinen duerfen.
 */
export function jobPayloadSummary(type: string, payload: unknown): { label: string; value: string }[] {
  if (!isRecord(payload)) return [];
  const out: { label: string; value: string }[] = [];
  const add = (label: string, key: string) => {
    const value = text(payload[key]);
    if (value) out.push({ label, value: value.slice(0, 200) });
  };
  if (type === "email.send") {
    add("Vorlage", "template");
    add("An", "to");
    add("Sprache", "locale");
    return out;
  }
  add("Bestellung", "orderId");
  add("Lieferantenbestellung", "purchaseOrderId");
  add("Lieferant", "supplierId");
  add("Erstattung", "refundId");
  add("Zahlung", "paymentId");
  return out;
}
