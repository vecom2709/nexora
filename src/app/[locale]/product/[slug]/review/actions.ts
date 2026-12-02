"use server";

import { z } from "zod";
import { rateLimitByIp, requestLocale, runShopAction } from "@/components/shop/checkout/server";
import type { ActionResult } from "@/lib/ui/action";
import { requireUser } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { DomainError } from "@/server/contracts";
import { REVIEW_AUTHOR_MAX, REVIEW_BODY_MAX, REVIEW_TITLE_MAX, submitReview } from "@/server/reviews";

/**
 * Bewertung einreichen. Berechtigung: angemeldeter Kunde mit vollstaendiger Anmeldung; das Reviews-Modul
 * prueft zusaetzlich, dass die Bestellposition ihm gehoert und zugestellt ist. Ergebnis: Status "pending"
 * bis zur Moderation. Audit-Eintrag "review.submitted".
 */
const schema = z.object({
  orderItemId: z.uuid(),
  rating: z.coerce.number().int().min(1, "ratingRequired").max(5, "ratingRequired"),
  title: z.string().trim().max(REVIEW_TITLE_MAX, "tooLong").optional().default(""),
  body: z.string().trim().max(REVIEW_BODY_MAX, "tooLong").optional().default(""),
  authorName: z.string().trim().max(REVIEW_AUTHOR_MAX, "tooLong").optional().default(""),
});

function text(formData: FormData, name: string): string | undefined {
  const value = formData.get(name);
  return typeof value === "string" ? value : undefined;
}

export async function submitReviewAction(_prev: ActionResult<{ status: "pending" | "published" }> | null, formData: FormData): Promise<ActionResult<{ status: "pending" | "published" }>> {
  return runShopAction(async () => {
    await rateLimitByIp("review-submit", 10, 600);
    const user = await requireUser();
    if (user.mfaEnabled && !user.mfaVerified) throw new DomainError("mfa_required", "Zweiter Faktor fehlt");
    const data = schema.parse({
      orderItemId: text(formData, "orderItemId"),
      rating: text(formData, "rating") ?? "",
      title: text(formData, "title"),
      body: text(formData, "body"),
      authorName: text(formData, "authorName"),
    });
    const result = await submitReview({
      orderItemId: data.orderItemId,
      userId: user.id,
      rating: data.rating,
      title: data.title || null,
      body: data.body || null,
      authorName: data.authorName || null,
      locale: await requestLocale(),
    });
    await writeAudit({
      action: "review.submitted",
      entity: "product_review",
      entityId: result.reviewId,
      data: { orderItemId: data.orderItemId, rating: data.rating },
      actorId: user.id,
      actorEmail: user.email,
      ip: await currentIpOrNull(),
    });
    return { status: result.status };
  });
}
