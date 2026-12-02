"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { formText } from "@/components/admin/ops/system/form-input";
import { OPS_ROUTES } from "@/components/admin/ops/system/routes";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { requirePermission } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { DomainError } from "@/server/contracts";
import { enqueueJob } from "@/server/jobs";
import { isBackupRunning, latestHeartbeat, readHeartbeats, runBackup } from "@/server/ops";

const schema = z.object({ kind: z.enum(["database", "full"], "validation.choice") });

export type BackupNowResult = { mode: "queued" | "direct"; status: "queued" | "succeeded" | "failed"; file: string | null };

/**
 * "Jetzt sichern" (Berechtigung backups.manage). Laeuft die Jobverarbeitung (frischer Herzschlag), wird der Job
 * backup.run eingereiht; ohne Worker/Cron wird direkt gesichert, damit der Klick nicht ins Leere laeuft.
 */
export async function backupNowAction(_: ActionResult<BackupNowResult> | null, formData: FormData): Promise<ActionResult<BackupNowResult>> {
  return runAction(async () => {
    const actor = await requirePermission("backups.manage");
    const { kind } = schema.parse({ kind: formText(formData, "kind") });
    if (await isBackupRunning()) throw new DomainError("backup_running");
    const ip = await currentIpOrNull();
    const processing = latestHeartbeat(await readHeartbeats());

    if (processing.fresh) {
      await enqueueJob("backup.run", { kind, triggeredBy: actor.id }, { dedupeKey: `backup.run:manual:${new Date().toISOString().slice(0, 16)}`, maxAttempts: 1 });
      await writeAudit({ action: "ops.backup_requested", entity: "backup", data: { kind, mode: "queued" }, actorId: actor.id, actorEmail: actor.email, ip });
      revalidatePath(OPS_ROUTES.backups);
      return { mode: "queued", status: "queued", file: null };
    }

    const result = await runBackup(kind, actor.id);
    await writeAudit({
      action: "ops.backup_requested",
      entity: "backup",
      entityId: result.backupRunId,
      data: { kind, mode: "direct", status: result.status },
      actorId: actor.id,
      actorEmail: actor.email,
      ip,
    });
    revalidatePath(OPS_ROUTES.backups);
    if (result.status === "failed") throw new DomainError("backup_failed", result.error ?? undefined);
    return { mode: "direct", status: result.status, file: result.path ? (result.path.split(/[\\/]/).pop() ?? null) : null };
  }, { exposeMessage: true });
}
