import { NextResponse } from "next/server";
import { isAdminReferer } from "@/components/shop/account/next-path";
import { localeFromPathname } from "@/i18n/alternates";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/lib/countries";
import { env } from "@/lib/env";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { assertSameOrigin, clientIpFromHeaders, logout, rateLimit } from "@/server/auth";
import { DomainError } from "@/server/contracts";

/**
 * Abmelden (Shop und Verwaltung): POST-Formular. Prueft die Herkunft der Anfrage (CSRF), beendet die Sitzung
 * und leitet weiter - aus der Verwaltung (Formularfeld from=admin oder Referer unter /admin) zur
 * Verwaltungsanmeldung, sonst zur Startseite der Sprache. Das Ziel wird nie aus der Anfrage uebernommen.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } as const;

function plain(status: number, text: string): Response {
  return new Response(text, { status, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });
}

function refererLocale(referer: string | null, appOrigin: string): Locale | null {
  if (!referer) return null;
  try {
    const url = new URL(referer);
    return url.origin === appOrigin ? localeFromPathname(url.pathname) : null;
  } catch {
    return null;
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
  } catch (error) {
    if (error instanceof DomainError) return plain(403, "Forbidden");
    throw error;
  }

  try {
    const ip = clientIpFromHeaders((name) => request.headers.get(name));
    await rateLimit(`ui:logout:ip:${ip}`, ip === "unknown" ? 1200 : 60, 5 * 60);
  } catch (error) {
    if (error instanceof DomainError && error.code === "rate_limited") return plain(429, "Too Many Requests");
    // Abmelden soll auch dann gelingen, wenn der Zaehler gerade nicht erreichbar ist.
    console.error("[logout] Rate-Limit konnte nicht geprueft werden:", error);
  }

  let from: string | null = null;
  let formLocale: string | null = null;
  try {
    const form = await request.formData();
    const rawFrom = form.get("from");
    const rawLocale = form.get("locale");
    from = typeof rawFrom === "string" ? rawFrom : null;
    formLocale = typeof rawLocale === "string" ? rawLocale : null;
  } catch {
    // Ohne (lesbaren) Formularinhalt entscheidet allein der Referer.
  }

  await logout();

  const appOrigin = new URL(env().APP_URL).origin;
  const referer = request.headers.get("referer");
  const fromAdmin = from === "admin" || isAdminReferer(referer, appOrigin);
  const locale: Locale = formLocale && isLocale(formLocale) ? formLocale : (refererLocale(referer, appOrigin) ?? DEFAULT_LOCALE);
  const target = new URL(fromAdmin ? ADMIN_ROUTES.login : `/${locale}`, appOrigin);

  // 303: der Browser ruft das Ziel mit GET ab.
  return NextResponse.redirect(target, { status: 303, headers: NO_STORE });
}
