import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { routing } from "@/i18n/routing";
import { buildCsp, createNonce, NONCE_HEADER, PATHNAME_HEADER } from "@/lib/ui/csp";

const handleI18n = createMiddleware(routing);

function isUnder(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Laeuft vor jeder Seitenanfrage: Sprach-Routing fuer den Shop, CSP mit Nonce, Schutzheader fuer die Verwaltung.
 * Bewusst ohne Datenbankzugriff; der Zugriffsschutz der Verwaltung liegt im Layout (requireStaff).
 */
export default function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const nonce = createNonce();
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV !== "production" });

  // Next.js liest die Nonce aus dem CSP-Anfrageheader und setzt sie auf die eigenen Skripte.
  request.headers.set(NONCE_HEADER, nonce);
  request.headers.set("content-security-policy", csp);
  request.headers.set(PATHNAME_HEADER, pathname);

  const isAdmin = isUnder(pathname, "/admin");
  const isApi = isUnder(pathname, "/api");

  const response =
    isAdmin || isApi
      ? NextResponse.next({ request: { headers: new Headers(request.headers) } })
      : handleI18n(request);

  response.headers.set("Content-Security-Policy", csp);

  if (isAdmin) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    response.headers.set("Cache-Control", "no-store");
  }

  return response;
}

export const config = {
  // Alles ausser Next-Interna, robots/sitemap/favicon und Dateien mit echter Endung am Pfadende
  // (Bilder, Schriften, Skripte ...). Pfade mit Punkt mitten im Pfad oder in Slugs (z. B. "serie-1.5",
  // E-Mail-Adressen in der Verwaltung) laufen weiterhin durch den Proxy und bekommen CSP, Schutzheader und Sprache.
  // Der Punkt steht als Zeichenklasse "[.]": Next entfernt beim Uebersetzen des Matchers Backslash-Escapes,
  // aus "\\." wuerde ein beliebiges Zeichen. Der Test src/proxy.test.ts prueft den Matcher ueber Nexts eigene Uebersetzung.
  matcher: ["/((?!_next/static|_next/image|_vercel|favicon[.]ico|robots[.]txt|sitemap[.]xml|.*[.](?:svg|png|jpg|jpeg|gif|webp|avif|ico|css|js|map|txt|xml|woff2?|ttf|otf|webmanifest)$).*)"],
};
