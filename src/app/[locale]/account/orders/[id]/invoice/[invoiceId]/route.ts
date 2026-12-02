import { NextResponse } from "next/server";
import { z } from "zod";
import { loginHref } from "@/components/shop/account/next-path";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { errorResponse, findOwnOrder, PRIVATE_HEADERS, safeFilename } from "@/components/shop/account/server";
import { isLocale } from "@/lib/countries";
import { env } from "@/lib/env";
import { renderInvoicePdf } from "@/server/accounting";
import { clientIpFromHeaders, rateLimit, requireUser } from "@/server/auth";
import { DomainError } from "@/server/contracts";

/**
 * PDF-Download eines Belegs (Rechnung, Zahlungsbeleg, Gutschrift) aus dem Kundenkonto.
 * Zugriff nur fuer das angemeldete Konto, dem die Bestellung gehoert, und nur fuer Dokumente genau dieser
 * Bestellung. Alles andere wird ohne weiteren Hinweis als "nicht gefunden" beantwortet.
 * Reiner Lesezugriff (GET), daher keine Same-Origin-Pruefung noetig.
 */

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ locale: string; id: string; invoiceId: string }> };

const uuid = z.uuid();

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const { locale, id, invoiceId } = await context.params;
  if (!isLocale(locale)) return errorResponse(404, "not_found", locale);

  const orderId = uuid.safeParse(id);
  const documentId = uuid.safeParse(invoiceId);

  let userId: string;
  try {
    const user = await requireUser();
    userId = user.id;
  } catch (error) {
    if (error instanceof DomainError && (error.code === "unauthenticated" || error.code === "forbidden")) {
      // Abgelaufene Sitzung: zur Anmeldung und danach zurueck zur Bestellung (nicht direkt zum Download).
      const back = orderId.success ? ACCOUNT_ROUTES.order(orderId.data) : ACCOUNT_ROUTES.orders;
      return NextResponse.redirect(new URL(loginHref(locale, back), new URL(env().APP_URL).origin), { status: 303, headers: PRIVATE_HEADERS });
    }
    console.error("[account-invoice] Sitzung konnte nicht geprueft werden:", error);
    return errorResponse(500, "internal", locale);
  }

  try {
    const ip = clientIpFromHeaders((name) => request.headers.get(name));
    await rateLimit(`ui:account-invoice:ip:${ip}`, ip === "unknown" ? 600 : 30, 60);
    await rateLimit(`ui:account-invoice:user:${userId}`, 30, 60);
  } catch (error) {
    if (error instanceof DomainError && error.code === "rate_limited") return errorResponse(429, "rate_limited", locale);
    console.error("[account-invoice] Rate-Limit konnte nicht geprueft werden:", error);
    return errorResponse(500, "internal", locale);
  }

  if (!orderId.success || !documentId.success) return errorResponse(404, "not_found", locale);

  try {
    const order = await findOwnOrder(userId, orderId.data);
    if (!order) return errorResponse(404, "not_found", locale);
    // Das Dokument muss zu genau dieser Bestellung gehoeren.
    if (!order.invoices.some((invoice) => invoice.id === documentId.data)) return errorResponse(404, "not_found", locale);

    const pdf = await renderInvoicePdf(documentId.data);
    const body = new Uint8Array(pdf.bytes);
    return new Response(body, {
      status: 200,
      headers: {
        ...PRIVATE_HEADERS,
        "Content-Type": "application/pdf",
        "Content-Length": String(body.byteLength),
        "Content-Disposition": `attachment; filename="${safeFilename(pdf.filename, "pdf", "document")}"`,
      },
    });
  } catch (error) {
    if (error instanceof DomainError && (error.code === "not_found" || error.code.endsWith("_not_found"))) {
      return errorResponse(404, "not_found", locale);
    }
    console.error("[account-invoice] PDF konnte nicht erstellt werden:", error);
    return errorResponse(500, "internal", locale);
  }
}
