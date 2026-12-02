import { opsErrorMessage } from "@/components/admin/ops/error-text";
import { isUuid } from "@/components/admin/ops/search-params";
import { requirePermission } from "@/server/auth";
import { DomainError } from "@/server/contracts";
import { buildPurchaseOrderCsv } from "@/server/suppliers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" } as const;

function textResponse(status: number, message: string): Response {
  return new Response(message, { status, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });
}

/** Bestell-CSV einer Lieferantenbestellung als Download (Berechtigung suppliers.read). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    await requirePermission("suppliers.read");
    const { id } = await params;
    if (!isUuid(id)) throw new DomainError("purchase_order_not_found");
    const { filename, content } = await buildPurchaseOrderCsv(id);
    const safeName = filename.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 150) || "bestellung.csv";
    return new Response(content, {
      status: 200,
      headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${safeName}"` },
    });
  } catch (error) {
    if (error instanceof DomainError) {
      const status = error.code === "unauthenticated" ? 401 : error.code === "forbidden" ? 403 : error.code.endsWith("_not_found") ? 404 : 400;
      return textResponse(status, opsErrorMessage(error.code));
    }
    console.error("[admin] Bestell-CSV konnte nicht erzeugt werden:", error);
    return textResponse(500, "Die Datei konnte nicht erzeugt werden. Bitte versuchen Sie es erneut.");
  }
}
