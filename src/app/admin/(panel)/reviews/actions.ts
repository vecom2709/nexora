"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermission } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { moderateReview, REVIEW_NOTE_MAX } from "@/server/reviews";

/**
 * Moderation der Kundenbewertungen. Berechtigung: service.write (Kundenservice, Administration, Eigentuemer).
 * Jede Entscheidung wird im Audit-Log protokolliert.
 */
const schema = z.object({
  reviewId: z.uuid(),
  decision: z.enum(["published", "rejected"]),
  note: z.string().trim().max(REVIEW_NOTE_MAX).optional().default(""),
});

export async function moderateReviewAction(_prev: ActionResult<{ decision: "published" | "rejected" }> | null, formData: FormData): Promise<ActionResult<{ decision: "published" | "rejected" }>> {
  return runAction(async () => {
    const actor = await requirePermission("service.write");
    const data = schema.parse({
      reviewId: formData.get("reviewId"),
      decision: formData.get("decision"),
      note: formData.get("note") ?? undefined,
    });
    await moderateReview(data.reviewId, data.decision, actor.id, data.note || null);
    await writeAudit({
      action: data.decision === "published" ? "review.published" : "review.rejected",
      entity: "product_review",
      entityId: data.reviewId,
      data: { note: data.note || null },
      actorId: actor.id,
      actorEmail: actor.email,
      ip: await currentIpOrNull(),
    });
    revalidatePath(ADMIN_ROUTES.reviews);
    // Produktseiten zeigen veroeffentlichte Bewertungen und den Durchschnitt.
    revalidatePath("/[locale]/product/[slug]", "page");
    return { decision: data.decision };
  });
}
