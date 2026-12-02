import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { loadOrderForViewer } from "@/components/shop/checkout/server";
import { routing } from "@/i18n/routing";
import { DEFAULT_LOCALE } from "@/lib/countries";
import { errorMessageKey } from "@/lib/ui/errors";
import { renderInvoicePdf } from "@/server/accounting";
import { clientIpFromHeaders, rateLimit } from "@/server/auth";
import { DomainError } from "@/server/contracts";

/**
 * PDF-Download eines Belegs (Rechnung, Zahlungsbeleg, Gutschrift) zur Bestellung.
 * Zugriff nur mit gueltigem Zugriffstoken der Bestellung oder als angemeldeter Besitzer UND nur fuer
 * Dokumente, die zu genau dieser Bestellung gehoeren. Die Antwort wird nie zwischengespeichert.
 * Reiner Lesezugriff (GET), daher keine Same-Origin-Pruefung noetig.
 */

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ locale: string; number: string; invoiceId: string }> };

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

const invoiceIdSchema = z.uuid();
const tokenSchema = z.string().min(16).max(512);

async function errorResponse(status: number, code: string, locale: string): Promise<Response> {
  let message = code;
  try {
    const t = await getTranslations({ locale: hasLocale(routing.locales, locale) ? locale : DEFAULT_LOCALE, namespace: "errors" });
    message = t(errorMessageKey(code));
  } catch (error) {
    console.error("[order-invoice] Fehlertext konnte nicht geladen werden:", error);
  }
  return new Response(message, { status, headers: { ...PRIVATE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
}

/** Nur ASCII-Buchstaben, Ziffern, Punkt, Binde- und Unterstrich - sicher fuer Content-Disposition. */
function safeFilename(name: string): string {
  const clean = name
    .normalize("NFD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|-+$/g, "")
    .slice(0, 150);
  if (clean === "") return "document.pdf";
  return clean.toLowerCase().endsWith(".pdf") ? clean : `${clean}.pdf`;
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const { locale, number, invoiceId } = await context.params;

  try {
    const ip = clientIpFromHeaders((name) => request.headers.get(name));
    // Ohne ermittelbare IP teilen sich alle Anfragen einen Zaehler - dafuer gilt ein hoeheres Limit.
    await rateLimit(`order-invoice:${ip}`, ip === "unknown" ? 600 : 30, 60);
  } catch (error) {
    if (error instanceof DomainError && error.code === "rate_limited") return errorResponse(429, "rate_limited", locale);
    console.error("[order-invoice] Rate-Limit konnte nicht geprueft werden:", error);
    return errorResponse(500, "internal", locale);
  }

  // Alles, was nicht eindeutig passt, wird als "nicht gefunden" beantwortet - ohne Hinweis, was fehlt.
  const id = invoiceIdSchema.safeParse(invoiceId);
  if (!hasLocale(routing.locales, locale) || !id.success) return errorResponse(404, "not_found", locale);

  const token = tokenSchema.safeParse(new URL(request.url).searchParams.get("token"));

  try {
    const access = await loadOrderForViewer(number, token.success ? token.data : null);
    if (!access) return errorResponse(404, "not_found", locale);
    // Das Dokument muss zu genau dieser Bestellung gehoeren.
    if (!access.order.invoices.some((invoice) => invoice.id === id.data)) return errorResponse(404, "not_found", locale);

    const pdf = await renderInvoicePdf(id.data);
    const body = new Uint8Array(pdf.bytes);
    return new Response(body, {
      status: 200,
      headers: {
        ...PRIVATE_HEADERS,
        "Content-Type": "application/pdf",
        "Content-Length": String(body.byteLength),
        "Content-Disposition": `attachment; filename="${safeFilename(pdf.filename)}"`,
      },
    });
  } catch (error) {
    if (error instanceof DomainError && (error.code === "not_found" || error.code.endsWith("_not_found"))) {
      return errorResponse(404, "not_found", locale);
    }
    console.error("[order-invoice] PDF konnte nicht erstellt werden:", error);
    return errorResponse(500, "internal", locale);
  }
}
