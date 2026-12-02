"use server";

import { revalidateAdmin } from "@/components/admin/commerce/lib/revalidate";
import { candidateStatusFormSchema, importCandidateFormSchema, readForm } from "@/components/admin/products/form-parse";
import { INTELLIGENCE_ROUTES, permissionAction } from "@/components/admin/products/guard";
import type { ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import type { SessionUser } from "@/server/contracts";
import { getCandidate, importCandidate, setCandidateStatus } from "@/server/finder";
import { enqueueJob } from "@/server/jobs";

type Result<T = unknown> = ActionResult<T>;

async function audit(actor: SessionUser, action: string, entityId: string | null, data: Record<string, unknown>): Promise<void> {
  await writeAudit({ action, entity: "product_candidate", entityId, data, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
}

/** Kandidat als Produktentwurf uebernehmen (Berechtigung products.write). */
export async function importCandidateAction(_previous: Result | null, formData: FormData): Promise<Result<{ productId: string }>> {
  return permissionAction("products.write", async (actor) => {
    const { candidateId, categoryId } = importCandidateFormSchema.parse(readForm(formData, ["candidateId", "categoryId"]));
    const candidate = await getCandidate(candidateId);
    const { productId } = await importCandidate(candidateId, { actorId: actor.id, categoryId });
    await audit(actor, "finder.candidate_imported", candidateId, {
      productId,
      supplierId: candidate?.supplierId ?? null,
      supplierSku: candidate?.supplierSku ?? null,
      score: candidate?.score ?? null,
      categoryId,
    });
    revalidateAdmin(INTELLIGENCE_ROUTES.finder, ADMIN_ROUTES.products);
    return { productId };
  });
}

export async function setCandidateStatusAction(_previous: Result | null, formData: FormData): Promise<Result<null>> {
  return permissionAction("products.write", async (actor) => {
    const { candidateId, status } = candidateStatusFormSchema.parse(readForm(formData, ["candidateId", "status"]));
    const change = await setCandidateStatus(candidateId, status);
    await audit(actor, "finder.candidate_status_changed", candidateId, change);
    revalidateAdmin(INTELLIGENCE_ROUTES.finder);
    return null;
  });
}

/** Neubewertung im Hintergrund (Job finder.rescore). */
export async function enqueueRescoreAction(): Promise<Result<null>> {
  return permissionAction("products.write", async (actor) => {
    const now = new Date();
    await enqueueJob("finder.rescore", {}, { dedupeKey: `finder.rescore:manual:${now.toISOString().slice(0, 16)}` });
    await audit(actor, "finder.rescore_requested", null, {});
    return null;
  });
}
