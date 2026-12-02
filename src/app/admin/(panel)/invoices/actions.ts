"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { markInvoiceExported, regenerateFatturapaXml, setSdiResult } from "@/server/accounting";
import { audit, requirePermission } from "@/server/auth";

const invoiceIdSchema = z.object({ invoiceId: z.uuid("Ungültige Dokument-ID.") });

const sdiResultSchema = z.object({
  invoiceId: z.uuid("Ungültige Dokument-ID."),
  status: z.enum(["sent", "delivered", "rejected"], "Bitte wählen Sie ein Ergebnis."),
  identifier: z.string().trim().max(100, "Höchstens 100 Zeichen."),
});

function revalidateInvoice(invoiceId: string): void {
  revalidatePath(ADMIN_ROUTES.invoices);
  revalidatePath(`${ADMIN_ROUTES.invoices}/${invoiceId}`);
}

/** FatturaPA-XML neu erzeugen (nach ergaenzten Stammdaten oder nach einer Ablehnung durch das SdI). */
export async function regenerateXmlAction(_prev: ActionResult<{ filename: string }> | null, formData: FormData): Promise<ActionResult<{ filename: string }>> {
  return runAction(
    async () => {
      const actor = await requirePermission("invoices.write");
      const { invoiceId } = invoiceIdSchema.parse({ invoiceId: formData.get("invoiceId") });
      const result = await regenerateFatturapaXml(invoiceId);
      await audit({ action: "invoice.fatturapa_regenerated", entity: "invoice", entityId: invoiceId, data: { filename: result.filename }, actor });
      revalidateInvoice(invoiceId);
      return result;
    },
    { exposeMessage: true },
  );
}

/** XML als exportiert markieren (nach dem Herunterladen fuer das Portal bzw. den Intermediaer). */
export async function markExportedAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      const actor = await requirePermission("invoices.write");
      const { invoiceId } = invoiceIdSchema.parse({ invoiceId: formData.get("invoiceId") });
      await markInvoiceExported(invoiceId);
      await audit({ action: "invoice.fatturapa_marked_exported", entity: "invoice", entityId: invoiceId, actor });
      revalidateInvoice(invoiceId);
    },
    { exposeMessage: true },
  );
}

/** Ergebnis der extern erfolgten SdI-Uebermittlung festhalten. */
export async function setSdiResultAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      const actor = await requirePermission("invoices.write");
      const input = sdiResultSchema.parse({
        invoiceId: formData.get("invoiceId"),
        status: formData.get("status"),
        identifier: formData.get("identifier") ?? "",
      });
      await setSdiResult(input.invoiceId, input.status, input.identifier === "" ? null : input.identifier);
      await audit({
        action: "invoice.sdi_result_set",
        entity: "invoice",
        entityId: input.invoiceId,
        data: { status: input.status, identifier: input.identifier === "" ? null : input.identifier },
        actor,
      });
      revalidateInvoice(input.invoiceId);
    },
    { exposeMessage: true },
  );
}
