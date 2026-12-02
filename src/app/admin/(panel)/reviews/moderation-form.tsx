"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useAdminTranslations } from "@/i18n/admin-client";
import type { ActionResult } from "@/lib/ui/action";
import { moderateReviewAction } from "./actions";

export type ModerationFormProps = {
  reviewId: string;
  status: "pending" | "published" | "rejected";
  noteMax: number;
};

/** Veroeffentlichen oder ablehnen, optional mit interner Notiz. */
export function ModerationForm({ reviewId, status, noteMax }: ModerationFormProps) {
  const t = useAdminTranslations("reviews");
  const common = useAdminTranslations("common");
  const { toast } = useToast();
  const router = useRouter();
  const noteId = useId();
  const [note, setNote] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const decide = (decision: "published" | "rejected") => {
    const formData = new FormData();
    formData.set("reviewId", reviewId);
    formData.set("decision", decision);
    formData.set("note", note);
    startTransition(async () => {
      let result: ActionResult<{ decision: "published" | "rejected" }>;
      try {
        result = await moderateReviewAction(null, formData);
      } catch {
        result = { ok: false, code: "network" };
      }
      if (result.ok) {
        setError(null);
        setNote("");
        toast({ tone: "success", title: result.data.decision === "published" ? t("moderation.published") : t("moderation.rejected") });
        router.refresh();
      } else {
        const message =
          result.code === "forbidden"
            ? common("errors.forbidden")
            : result.code === "unauthenticated"
              ? common("errors.unauthenticated")
              : result.code === "validation"
                ? common("errors.validation")
                : result.code === "review_not_found"
                  ? t("moderation.notFound")
                  : common("errors.internal");
        setError(message);
        toast({ tone: "danger", title: message });
      }
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={noteId} className="text-xs font-medium text-muted-foreground">
        {t("moderation.note")} <span className="font-normal">({common("form.optional")})</span>
      </label>
      <textarea
        id={noteId}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        maxLength={noteMax}
        rows={2}
        className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-foreground focus-visible:border-ring focus-visible:outline-offset-0"
      />
      <div className="flex flex-wrap gap-2">
        {status !== "published" ? (
          <Button type="button" size="sm" loading={pending} onClick={() => decide("published")}>
            {t("moderation.publish")}
          </Button>
        ) : null}
        {status !== "rejected" ? (
          <Button type="button" size="sm" variant="outline" loading={pending} onClick={() => decide("rejected")}>
            {t("moderation.reject")}
          </Button>
        ) : null}
      </div>
      <p aria-live="polite" className="text-sm text-danger empty:hidden">
        {error}
      </p>
    </div>
  );
}
