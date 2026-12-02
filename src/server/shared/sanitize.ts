/**
 * Fehlertexte fuer Protokolle und Datenbankspalten (jobs.last_error, stripe_events.error) entschaerfen:
 * keine Abfrageparameter, keine E-Mail-Adressen, keine Tokens oder Abfrage-Teile von URLs.
 * Reine Funktionen ohne Abhaengigkeiten.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STRIPE_ID_RE = /^(?:cs|pi|ch|re|evt|txn|dp|py|in|cus|pm|seti|acct)_(?:test_|live_)?[A-Za-z0-9]+$/;

/** Maskiert E-Mail-Adressen, URL-Abfrageteile und lange zufaellige Zeichenketten (UUIDs und Stripe-Objekt-IDs bleiben lesbar). */
export function maskSecrets(text: string): string {
  return (
    text
      // Abfrage- und Fragmentteil von URLs (Reset-/Bestaetigungslinks tragen dort das Token).
      .replace(/(https?:\/\/[^\s"'<>?#]+)[?#][^\s"'<>]*/gi, "$1?[entfernt]")
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
      // Geheime Schluessel (Stripe, Webhook) unabhaengig von der Laenge.
      .replace(/\b(?:sk|rk|whsec)_(?:test_|live_)?[A-Za-z0-9]{8,}\b/g, "[schluessel]")
      .replace(/[A-Za-z0-9_-]{32,}/g, (match) => (UUID_RE.test(match) || STRIPE_ID_RE.test(match) ? match : "[token]"))
  );
}

/**
 * Drizzle haengt an fehlgeschlagene Abfragen "params: ..." mit allen Werten an. Dieser Teil wird entfernt,
 * der Rest (SQL-Text, Ursache) bleibt zur Diagnose erhalten und wird zusaetzlich maskiert.
 */
export function sanitizeErrorText(text: string): string {
  const withoutParams = text.replace(/\n?[ \t]*params:[\s\S]*?(?=\n[ \t]*cause:|$)/i, "\nparams: [entfernt]");
  return maskSecrets(withoutParams);
}

/** Text eines Fehlers samt Ursache (Drizzle legt den eigentlichen Datenbankfehler in `cause` ab), entschaerft. */
export function describeErrorSafely(err: unknown): string {
  let text: string;
  if (err instanceof Error) {
    text = err.message;
    const cause = (err as { cause?: unknown }).cause;
    // Erst entschaerfen, dann die Ursache anhaengen: der Parameterblock reicht bis zum Textende.
    text = sanitizeErrorText(text);
    if (cause instanceof Error && cause.message && !text.includes(cause.message)) text += `\ncause: ${maskSecrets(cause.message)}`;
    return text;
  }
  text = typeof err === "string" ? err : (JSON.stringify(err) ?? String(err));
  return sanitizeErrorText(text);
}
