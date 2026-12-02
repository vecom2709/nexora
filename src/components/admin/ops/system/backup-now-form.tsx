"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import { ActionMessage, Button, Field, Select } from "@/components/ui";
import { useAdminTranslations } from "@/i18n/admin-client";
import type { ActionResult } from "@/lib/ui/action";
import { useActionErrorText } from "./i18n-form";

type BackupNowResult = { mode: "queued" | "direct"; status: "queued" | "succeeded" | "failed"; file: string | null };
type Action = (previous: ActionResult<BackupNowResult> | null, formData: FormData) => Promise<ActionResult<BackupNowResult>>;

/** Formular "Jetzt sichern" mit Auswahl der Art und einer Meldung je nach Weg (eingereiht oder direkt gesichert). */
export function BackupNowForm({ action, disabled }: { action: Action; disabled?: boolean }) {
  const t = useAdminTranslations("ops");
  const errorText = useActionErrorText();
  const [state, formAction, actionPending] = useActionState(action, null);
  const [transitionPending, startTransition] = useTransition();
  const pending = actionPending || transitionPending;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  };

  const success = state?.ok ? (state.data.mode === "queued" ? t("backups.queued") : t("backups.createdDirect", { file: state.data.file ?? "" })) : undefined;

  return (
    <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t("backups.kind")} className="w-full sm:w-72">
          <Select
            name="kind"
            defaultValue="database"
            options={[
              { value: "database", label: t("backups.kindDatabase") },
              { value: "full", label: t("backups.kindFull") },
            ]}
          />
        </Field>
        <Button type="submit" loading={pending} disabled={disabled}>
          {t("backups.now")}
        </Button>
      </div>
      <ActionMessage result={state} success={success} translate={errorText} />
    </form>
  );
}
