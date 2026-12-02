import { buildFatturapaZip, pendingFatturapaFiles } from "@/components/admin/finance/fatturapa-export";
import { isIsoDate, isoToDate, queryString } from "@/components/admin/finance/format";
import { downloadResponse, errorResponse } from "@/components/admin/finance/route-helpers";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { can } from "@/lib/permissions";
import { exportFatturapaZipEntries, markInvoiceExported } from "@/server/accounting";
import { assertSameOrigin, audit, requireAnyPermission } from "@/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Zurueck zur Liste mit einem Hinweis (303: der Browser ruft die Liste per GET ab). */
function backToList(notice: "empty" | "invalid" | "failed"): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: `${ADMIN_ROUTES.invoices}${queryString({ export: notice })}`, "Cache-Control": "no-store" },
  });
}

/**
 * Sammel-Export: alle noch nicht exportierten FatturaPA-Dateien des Zeitraums als ZIP.
 * Reihenfolge: Archiv bauen und pruefen -> Dokumente als exportiert markieren -> Archiv ausliefern.
 * Scheitert das Markieren eines Dokuments, wird nichts ausgeliefert; bereits markierte Dokumente bleiben
 * "Exportiert" und lassen sich einzeln ueber die Detailseite herunterladen.
 */
export async function POST(request: Request): Promise<Response> {
  let stage: "auth" | "work" = "auth";
  try {
    assertSameOrigin(request);
    // Schreibend (invoices.write): offene Dateien exportieren und als exportiert markieren.
    // Nur lesend (z. B. Commercialista mit invoices.read): Archiv aller Dateien des Zeitraums, ohne Statusaenderung.
    const actor = await requireAnyPermission(["invoices.write", "invoices.read"]);
    const writer = can(actor.role, "invoices.write");
    stage = "work";

    const form = await request.formData();
    const from = String(form.get("from") ?? "").trim();
    const to = String(form.get("to") ?? "").trim();
    if (!isIsoDate(from) || !isIsoDate(to) || from > to) return backToList("invalid");

    const files = writer ? await pendingFatturapaFiles(isoToDate(from), isoToDate(to)) : await exportFatturapaZipEntries(isoToDate(from), isoToDate(to));
    if (files.length === 0) return backToList("empty");

    const { zip, names } = buildFatturapaZip(files);
    if (writer) for (const file of files) await markInvoiceExported(file.invoiceId);
    await audit({
      action: writer ? "invoice.fatturapa_bulk_exported" : "invoice.fatturapa_archive_downloaded",
      entity: "invoice",
      data: { from, to, count: files.length, invoiceIds: files.map((file) => file.invoiceId).slice(0, 100), files: [...names.values()].slice(0, 100) },
      actor,
    });

    const body = new Uint8Array(zip).buffer;
    return downloadResponse(body, {
      filename: `fatturapa-${from}_${to}.zip`,
      contentType: "application/zip",
      headers: { "Content-Length": String(zip.length) },
    });
  } catch (error) {
    if (stage === "auth") return errorResponse(error);
    console.error("[invoices] Sammel-Export fehlgeschlagen:", error);
    return backToList("failed");
  }
}
