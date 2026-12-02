import { NextResponse } from "next/server";
import { loginHref } from "@/components/shop/account/next-path";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { errorResponse, PRIVATE_HEADERS } from "@/components/shop/account/server";
import { isLocale } from "@/lib/countries";
import { env } from "@/lib/env";
import { assertSameOrigin, clientIpFromHeaders, exportUserData, rateLimit, requireUser } from "@/server/auth";
import { DomainError, type SessionUser } from "@/server/contracts";

/**
 * Datenexport (Art. 15 und 20 DSGVO) als JSON-Download. POST, weil jeder Abruf protokolliert wird
 * (gdpr_requests, Audit-Log): die Anfrage muss von der eigenen Herkunft stammen und das Konto angemeldet sein.
 * Exportiert werden ausschliesslich die Daten des angemeldeten Kontos - die Anfrage enthaelt keine Konto-ID.
 */

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ locale: string }> };

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  const { locale } = await context.params;
  if (!isLocale(locale)) return errorResponse(404, "not_found", locale);

  try {
    assertSameOrigin(request);
  } catch (error) {
    if (error instanceof DomainError) return errorResponse(403, "forbidden", locale);
    throw error;
  }

  let user: SessionUser;
  try {
    user = await requireUser();
  } catch (error) {
    if (error instanceof DomainError && (error.code === "unauthenticated" || error.code === "forbidden")) {
      const target = new URL(loginHref(locale, ACCOUNT_ROUTES.privacy), new URL(env().APP_URL).origin);
      return NextResponse.redirect(target, { status: 303, headers: PRIVATE_HEADERS });
    }
    console.error("[account-export] Sitzung konnte nicht geprueft werden:", error);
    return errorResponse(500, "internal", locale);
  }

  try {
    const ip = clientIpFromHeaders((name) => request.headers.get(name));
    await rateLimit(`ui:data-export:ip:${ip}`, ip === "unknown" ? 200 : 10, 60 * 60);
    await rateLimit(`ui:data-export:user:${user.id}`, 5, 60 * 60);
  } catch (error) {
    if (error instanceof DomainError && error.code === "rate_limited") return errorResponse(429, "rate_limited", locale);
    console.error("[account-export] Rate-Limit konnte nicht geprueft werden:", error);
    return errorResponse(500, "internal", locale);
  }

  try {
    const data = await exportUserData(user.id, { actor: user });
    const body = JSON.stringify(data, null, 2);
    const day = data.exportedAt.slice(0, 10).replace(/[^0-9-]/g, "");
    return new Response(body, {
      status: 200,
      headers: {
        ...PRIVATE_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="data-export-${day}.json"`,
      },
    });
  } catch (error) {
    if (error instanceof DomainError && error.code === "user_not_found") return errorResponse(404, "not_found", locale);
    console.error("[account-export] Export konnte nicht erstellt werden:", error);
    return errorResponse(500, "internal", locale);
  }
}
