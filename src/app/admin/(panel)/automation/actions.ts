"use server";

import { revalidatePath } from "next/cache";
import { OPS_ACTION, formUuid } from "@/components/admin/ops/server-helpers";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { audit, requirePermission } from "@/server/auth";
import { retryJob } from "@/server/jobs";

/** Setzt einen gescheiterten Job auf sofortige Ausfuehrung mit frischem Versuchszaehler. */
export async function retryJobAction(_: ActionResult<unknown> | null, formData: FormData): Promise<ActionResult<unknown>> {
  return runAction(async () => {
    // Jobs wiederholen veraendert den Betrieb: Eigentuemer und Administratoren (settings.write).
    const actor = await requirePermission("settings.write");
    const id = formUuid(formData, "id", "job_not_found");
    await retryJob(id);
    await audit({ action: "job.retried", entity: "job", entityId: id, actor });
    revalidatePath(ADMIN_ROUTES.automation);
  }, OPS_ACTION);
}
