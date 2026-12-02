import { revalidatePath } from "next/cache";
import { isUuid } from "@/components/admin/ops/search-params";
import { FEED_UPLOAD_MAX_BYTES, OPS_ACTION, decodeUpload, jsonResult, readUpload } from "@/components/admin/ops/server-helpers";
import type { FeedUploadResult } from "@/components/admin/ops/upload-forms";
import { runAction } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { assertSameOrigin, audit, requirePermission } from "@/server/auth";
import { DomainError } from "@/server/contracts";
import { getSupplier, importFeedFromText, listSyncRuns } from "@/server/suppliers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Einmaliger Import einer hochgeladenen Feed-Datei (CSV/XML) mit der gespeicherten Feldzuordnung.
 * Route Handler statt Server Action, damit die Dateigroesse vor dem Einlesen geprueft werden kann.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const result = await runAction<FeedUploadResult>(async () => {
    assertSameOrigin(request);
    const actor = await requirePermission("suppliers.write");
    const { id } = await params;
    if (!isUuid(id)) throw new DomainError("supplier_not_found");
    const supplier = await getSupplier(id);
    if (!supplier) throw new DomainError("supplier_not_found");
    if (supplier.type !== "csv_feed" && supplier.type !== "xml_feed") throw new DomainError("feed_not_configured");
    if (!supplier.feedMapping) throw new DomainError("feed_mapping_missing");

    const { file } = await readUpload(request, FEED_UPLOAD_MAX_BYTES);
    const text = await decodeUpload(file);
    const format = supplier.type === "csv_feed" ? "csv" : "xml";
    const path = `${ADMIN_ROUTES.suppliers}/${id}`;
    const fileInfo = { fileName: file.name.slice(0, 200), bytes: file.size };

    let runId: string;
    try {
      ({ runId } = await importFeedFromText(id, text, format));
    } catch (error) {
      await audit({
        action: "supplier.feed_import_failed",
        entity: "supplier",
        entityId: id,
        data: { code: supplier.code, ...fileInfo, error: error instanceof Error ? error.message : String(error) },
        actor,
      });
      revalidatePath(path);
      throw error;
    }

    const run = (await listSyncRuns(id, 5)).find((entry) => entry.id === runId) ?? null;
    const stats = run?.stats
      ? {
          read: run.stats.read,
          updated: run.stats.updated,
          created: run.stats.created,
          skipped: run.stats.skipped,
          deactivated: run.stats.deactivated,
          errorCount: run.stats.errors.length,
        }
      : null;
    await audit({
      action: "supplier.feed_imported",
      entity: "supplier",
      entityId: id,
      data: { code: supplier.code, runId, ...fileInfo, stats },
      actor,
    });
    revalidatePath(path);
    revalidatePath(ADMIN_ROUTES.suppliers);
    revalidatePath(ADMIN_ROUTES.products);
    return { runId, status: run?.status ?? null, stats };
  }, OPS_ACTION);
  return jsonResult(result);
}
