"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseFeedSourceOptions, parseMappingForm } from "@/components/admin/ops/feed-mapping";
import type { FeedPreview } from "@/components/admin/ops/feed-preview";
import { OPS_ACTION, formUuid, minuteKey } from "@/components/admin/ops/server-helpers";
import { parseSupplierForm } from "@/components/admin/ops/supplier-input";
import type { FeedMapping } from "@/db/schema";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { audit, requirePermission } from "@/server/auth";
import { DomainError } from "@/server/contracts";
import { enqueueJob } from "@/server/jobs";
import { createSupplier, getSupplier, testFeed, updateSupplier, type FeedTestResult } from "@/server/suppliers";

const supplierPath = (id: string) => `${ADMIN_ROUTES.suppliers}/${id}`;

/** Lieferant anlegen; danach weiter zur Detailseite (dort folgt die Feed-Zuordnung). */
export async function createSupplierAction(_: ActionResult<unknown> | null, formData: FormData): Promise<ActionResult<unknown>> {
  return runAction(async () => {
    const actor = await requirePermission("suppliers.write");
    const input = parseSupplierForm(formData);
    const supplier = await createSupplier({ ...input, credentials: input.credentials ?? null });
    await audit({
      action: "supplier.created",
      entity: "supplier",
      entityId: supplier.id,
      data: { code: supplier.code, name: supplier.name, type: supplier.type, credentialsSet: supplier.hasCredentials },
      actor,
    });
    revalidatePath(ADMIN_ROUTES.suppliers);
    redirect(`${supplierPath(supplier.id)}?created=1`);
  }, OPS_ACTION);
}

export async function updateSupplierAction(_: ActionResult<unknown> | null, formData: FormData): Promise<ActionResult<unknown>> {
  return runAction(async () => {
    const actor = await requirePermission("suppliers.write");
    const id = formUuid(formData, "id", "supplier_not_found");
    const input = parseSupplierForm(formData);
    const supplier = await updateSupplier(id, input);
    await audit({
      action: "supplier.updated",
      entity: "supplier",
      entityId: supplier.id,
      data: {
        code: supplier.code,
        name: supplier.name,
        type: supplier.type,
        active: supplier.active,
        autoForward: supplier.autoForward,
        syncIntervalMinutes: supplier.syncIntervalMinutes,
        // Nur die Tatsache der Aenderung, niemals die Werte.
        credentialsChanged: input.credentials !== undefined,
      },
      actor,
    });
    revalidatePath(ADMIN_ROUTES.suppliers);
    revalidatePath(supplierPath(id));
  }, OPS_ACTION);
}

const MAX_COLUMNS = 200;
const MAX_CELL = 200;

function clip(value: string): string {
  return value.length > MAX_CELL ? `${value.slice(0, MAX_CELL - 1)}…` : value;
}

/**
 * Ruft den Feed des Lieferanten ab und liefert Spalten und Vorschauzeilen - ohne zu schreiben.
 * Die Adresse kommt immer aus dem gespeicherten Lieferanten, nie aus dem Formular.
 */
export async function testFeedAction(_: ActionResult<FeedPreview> | null, formData: FormData): Promise<ActionResult<FeedPreview>> {
  return runAction(async () => {
    await requirePermission("suppliers.write");
    const id = formUuid(formData, "id", "supplier_not_found");
    const supplier = await getSupplier(id);
    if (!supplier) throw new DomainError("supplier_not_found");
    if (supplier.type !== "csv_feed" && supplier.type !== "xml_feed") throw new DomainError("feed_not_configured");
    if (!supplier.feedUrl) throw new DomainError("feed_url_missing");
    const format = supplier.type === "csv_feed" ? "csv" : "xml";

    let result: FeedTestResult;
    let usedSavedConfig = false;
    if (supplier.hasCredentials) {
      // Nur der Abruf ueber die Lieferanten-ID verwendet die verschluesselten Zugangsdaten.
      result = await testFeed(id);
      usedSavedConfig = true;
    } else {
      // Zuordnung aus der Maske, sofern sie schon vollstaendig ist - sonst nur Spalten und Rohzeilen.
      let fields: FeedMapping["fields"] | undefined;
      try {
        fields = parseMappingForm(formData, format).fields;
      } catch {
        fields = undefined;
      }
      result = await testFeed({ url: supplier.feedUrl, type: supplier.type, mapping: { ...parseFeedSourceOptions(formData, format), fields } });
    }

    return {
      format: result.format,
      columns: result.columns.slice(0, MAX_COLUMNS).map(clip),
      itemPath: result.itemPath,
      totalRows: result.totalRows,
      rows: result.rows.map((row) => ({
        line: row.line,
        raw: Object.fromEntries(
          Object.entries(row.raw)
            .slice(0, MAX_COLUMNS)
            .map(([key, value]) => [clip(key), clip(String(value ?? ""))]),
        ),
        item: row.item,
        error: row.error,
      })),
      usedSavedConfig,
    };
  }, OPS_ACTION);
}

/** Speichert die Feldzuordnung des Feeds (inkl. Aufschlag und "neue Artikel anlegen"). */
export async function saveFeedMappingAction(_: ActionResult<unknown> | null, formData: FormData): Promise<ActionResult<unknown>> {
  return runAction(async () => {
    const actor = await requirePermission("suppliers.write");
    const id = formUuid(formData, "id", "supplier_not_found");
    const supplier = await getSupplier(id);
    if (!supplier) throw new DomainError("supplier_not_found");
    if (supplier.type !== "csv_feed" && supplier.type !== "xml_feed") throw new DomainError("feed_not_configured");
    const mapping = parseMappingForm(formData, supplier.type === "csv_feed" ? "csv" : "xml");
    await updateSupplier(id, { feedMapping: mapping });
    await audit({ action: "supplier.feed_mapping_updated", entity: "supplier", entityId: id, data: { mapping }, actor });
    revalidatePath(supplierPath(id));
  }, OPS_ACTION);
}

/** Reiht den Feed-Abgleich als Job ein; die Verarbeitung uebernimmt der Worker bzw. der Cron-Endpunkt. */
export async function syncSupplierNowAction(_: ActionResult<unknown> | null, formData: FormData): Promise<ActionResult<unknown>> {
  return runAction(async () => {
    const actor = await requirePermission("suppliers.write");
    const id = formUuid(formData, "id", "supplier_not_found");
    const supplier = await getSupplier(id);
    if (!supplier) throw new DomainError("supplier_not_found");
    if (supplier.type === "manual") throw new DomainError("feed_not_configured");
    if ((supplier.type === "csv_feed" || supplier.type === "xml_feed") && !supplier.feedUrl) throw new DomainError("feed_url_missing");
    if ((supplier.type === "csv_feed" || supplier.type === "xml_feed") && !supplier.feedMapping) throw new DomainError("feed_mapping_missing");
    await enqueueJob("supplier.sync_feed", { supplierId: id }, { dedupeKey: `supplier.sync_feed:manual:${id}:${minuteKey()}` });
    await audit({ action: "supplier.sync_requested", entity: "supplier", entityId: id, data: { code: supplier.code }, actor });
    revalidatePath(supplierPath(id));
    revalidatePath(ADMIN_ROUTES.automation);
  }, OPS_ACTION);
}
