/** Anfrageheader, ueber den Layouts die Nonce lesen koennen (z. B. fuer <Script nonce>). */
export const NONCE_HEADER = "x-nonce";
/** Anfrageheader mit dem urspruenglichen Pfad (fuer hreflang-Alternates und Fehlerseiten). */
export const PATHNAME_HEADER = "x-shop-pathname";

/** Kryptografisch zufaellige Nonce (128 Bit, base64). */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Content-Security-Policy des Shops.
 * - Skripte nur mit Nonce ('strict-dynamic' erlaubt die von Next nachgeladenen Chunks).
 * - Keine fremden Verbindungen: Stripe Checkout laeuft als Weiterleitung, daher nur form-action.
 */
export function buildCsp(nonce: string, opts: { dev?: boolean } = {}): string {
  if (!/^[A-Za-z0-9+/=_-]+$/.test(nonce)) throw new Error("Ungueltige Nonce.");
  const dev = opts.dev === true;
  const directives: string[] = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "frame-ancestors 'none'",
    "form-action 'self' https://checkout.stripe.com",
    "base-uri 'self'",
    "object-src 'none'",
    "manifest-src 'self'",
  ];
  if (!dev) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}
