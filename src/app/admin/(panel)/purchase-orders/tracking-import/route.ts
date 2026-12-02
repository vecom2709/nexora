import { revalidatePath } from "next/cache";
import { isUuid } from "@/components/admin/ops/search-params";
import { OPS_ACTION, TRACKING_UPLOAD_MAX_BYTES, decodeUpload, jsonResult, readUpload } from "@/components/admin/ops/server-helpers";
import type { TrackingUploadResult } from "@/components/admin/ops/upload-forms";
import { actionError, runAction } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { assertSameOrigin, audit, requirePermission } from "@/server/auth";
import { DomainError } from "@/server/contracts";
import { getSupplier, importTrackingCsv } from "@/server/suppliers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REPORTED_ERRORS = 25;
const MAX_REPORTED_SHIPMENTS = 50;

/** Sendungsdaten eines Lieferanten aus einer CSV-Datei uebernehmen (Zuordnung ueber Bestell- bzw. Auftragsnummer). */
export async function POST(request: Request): Promise<Response> {
  let supplierMissing = false;
  const result = await runAction<TrackingUploadResult>(async () => {
    assertSameOrigin(request);
    const actor = await requirePermission("suppliers.write");
    const { file, form } = await readUpload(request, TRACKING_UPLOAD_MAX_BYTES);
    const supplierId = form.get("supplierId");
    if (typeof supplierId !== "string" || !isUuid(supplierId)) {
      supplierMissing = true;
      throw new DomainError("validation");
    }
    const supplier = await getSupplier(supplierId);
    if (!supplier) throw new DomainError("supplier_not_found");

    const report = await importTrackingCsv(supplierId, await decodeUpload(file));
    const shipments = report.shipments.slice(0, MAX_REPORTED_SHIPMENTS);
    await audit({
      action: "shipment.tracking_imported",
      entity: "supplier",
      entityId: supplierId,
      data: {
        code: supplier.code,
        fileName: file.name.slice(0, 200),
        rows: report.rows,
        created: report.created,
        duplicates: report.duplicates,
        errorCount: report.errors.length,
        purchaseOrders: shipments.map((s) => s.purchaseOrderNumber),
      },
      actor,
    });
    revalidatePath(ADMIN_ROUTES.purchaseOrders);
    revalidatePath(ADMIN_ROUTES.orders);
    for (const shipment of shipments) revalidatePath(`${ADMIN_ROUTES.purchaseOrders}/${shipment.purchaseOrderId}`);
    return {
      rows: report.rows,
      created: report.created,
      duplicates: report.duplicates,
      errors: report.errors.slice(0, MAX_REPORTED_ERRORS).map((e) => ({ line: e.line, message: e.message.slice(0, 300) })),
      errorCount: report.errors.length,
      shipments: shipments.map((s) => ({ line: s.line, purchaseOrderId: s.purchaseOrderId, purchaseOrderNumber: s.purchaseOrderNumber })),
    };
  }, OPS_ACTION);
  if (supplierMissing) return jsonResult(actionError("validation", { fieldErrors: { supplierId: ["Bitte einen Lieferanten wählen."] } }));
  return jsonResult(result);
}
