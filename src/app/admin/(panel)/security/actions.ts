"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { formText } from "@/components/admin/ops/system/form-input";
import { OPS_ROUTES } from "@/components/admin/ops/system/routes";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { canAssignRole } from "@/lib/permissions";
import { logoutAll, requirePermission, revokeSession } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { DomainError } from "@/server/contracts";
import { findSessionOwner, findUserRole } from "@/server/ops";

type Result = ActionResult<unknown>;

const uuid = z.uuid();

function ownerOnly(): DomainError {
  return new DomainError("forbidden", "Eigentuemer-Konten verwaltet nur der Eigentuemer.", { reason: "owner_only", permission: "owners.manage" });
}

/** Beendet eine einzelne Sitzung eines Verwaltungskontos (users.manage; Eigentuemer-Sitzungen nur durch den Eigentuemer). */
export async function revokeSessionAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("users.manage");
    const sessionId = uuid.safeParse(formText(formData, "sessionId"));
    if (!sessionId.success) throw new DomainError("not_found");
    const owner = await findSessionOwner(sessionId.data);
    if (!owner) throw new DomainError("not_found");
    if (!canAssignRole(actor.role, owner.role, owner.role)) throw ownerOnly();
    const removed = await revokeSession(owner.userId, sessionId.data);
    if (!removed) throw new DomainError("not_found");
    await writeAudit({
      action: "security.session_revoked",
      entity: "user",
      entityId: owner.userId,
      data: { sessionId: sessionId.data },
      actorId: actor.id,
      actorEmail: actor.email,
      ip: await currentIpOrNull(),
    });
    revalidatePath(OPS_ROUTES.security);
  });
}

/**
 * Beendet alle Sitzungen eines Kontos (users.manage; Eigentuemer nur durch den Eigentuemer).
 * Beim eigenen Konto bleibt die aktuelle Sitzung bestehen ("ueberall sonst abmelden").
 */
export async function revokeAllSessionsAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("users.manage");
    const userId = uuid.safeParse(formText(formData, "userId"));
    if (!userId.success) throw new DomainError("user_not_found");
    const role = await findUserRole(userId.data);
    if (!role) throw new DomainError("user_not_found");
    if (!canAssignRole(actor.role, role, role)) throw ownerOnly();
    const self = userId.data === actor.id;
    const count = await logoutAll(userId.data, { keepCurrent: self });
    await writeAudit({
      action: "security.sessions_revoked",
      entity: "user",
      entityId: userId.data,
      data: { count, keptCurrent: self },
      actorId: actor.id,
      actorEmail: actor.email,
      ip: await currentIpOrNull(),
    });
    revalidatePath(OPS_ROUTES.security);
    return { count };
  });
}
