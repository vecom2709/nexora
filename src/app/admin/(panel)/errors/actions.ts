"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { OPS_ROUTES } from "@/components/admin/ops/system/routes";
import { formText } from "@/components/admin/ops/system/form-input";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { requirePermission } from "@/server/auth";
import { DomainError } from "@/server/contracts";
import { resolveAllErrors, setErrorResolved } from "@/server/ops";

type Result = ActionResult<unknown>;

/*
 * Lesen: system.read. Als erledigt markieren veraendert Daten - dafuer system.write
 * (beide Berechtigungen haben nur Eigentuemer und Administratoren).
 */

const idSchema = z.object({ id: z.uuid() });
const sourceSchema = z.object({ source: z.string().trim().max(40).regex(/^[a-z0-9_.:-]*$/) });

function readId(formData: FormData): string {
  const parsed = idSchema.safeParse({ id: formText(formData, "id") });
  if (!parsed.success) throw new DomainError("not_found");
  return parsed.data.id;
}

export async function resolveErrorAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("system.write");
    const id = readId(formData);
    const result = await setErrorResolved(id, true, actor.id);
    await writeAudit({
      action: "ops.error_resolved",
      entity: "error_event",
      entityId: id,
      data: { fingerprint: result.fingerprint },
      actorId: actor.id,
      actorEmail: actor.email,
      ip: await currentIpOrNull(),
    });
    revalidatePath(OPS_ROUTES.errors);
  });
}

export async function reopenErrorAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("system.write");
    const id = readId(formData);
    const result = await setErrorResolved(id, false, actor.id);
    await writeAudit({
      action: "ops.error_reopened",
      entity: "error_event",
      entityId: id,
      data: { fingerprint: result.fingerprint },
      actorId: actor.id,
      actorEmail: actor.email,
      ip: await currentIpOrNull(),
    });
    revalidatePath(OPS_ROUTES.errors);
  });
}

export async function resolveAllErrorsAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("system.write");
    const { source } = sourceSchema.parse({ source: formText(formData, "source") });
    const count = await resolveAllErrors(actor.id, source === "" ? undefined : source);
    await writeAudit({
      action: "ops.errors_resolved_bulk",
      entity: "error_event",
      data: { source: source || null, count },
      actorId: actor.id,
      actorEmail: actor.email,
      ip: await currentIpOrNull(),
    });
    revalidatePath(OPS_ROUTES.errors);
    return { count };
  });
}
