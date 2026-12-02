"use client";

import { useActionState, useTransition, type FormEvent, type ReactNode } from "react";
import { ActionMessage, Button, ConfirmButton, type ButtonProps } from "@/components/ui";
import { useAdminTranslations } from "@/i18n/admin-client";
import type { ActionResult } from "@/lib/ui/action";
import { cn } from "@/lib/ui/cn";

/** Signatur der Server Actions dieses Bereichs (useActionState). */
export type ControlAction = (previous: ActionResult<unknown> | null, formData: FormData) => Promise<ActionResult<unknown>>;

/**
 * Uebersetzt Fehlercodes der Control-/Bank-/Stripe-Aktionen (Namensraum "control" -> errors.*).
 * Unbekannte Codes fallen auf eine allgemeine Meldung zurueck; interne Meldungen werden nie angezeigt.
 */
export function useControlErrorText(): (code: string) => string {
  const t = useAdminTranslations("control");
  return (code: string) => (t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.internal"));
}

/** Server Action in einer Transition aufrufen, ohne dass React Eingaben nach einem Fehler zuruecksetzt. */
export function useControlAction(action: ControlAction) {
  const [state, formAction, actionPending] = useActionState(action, null);
  const [transitionPending, startTransition] = useTransition();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    startTransition(() => formAction(data));
  };
  return { state, formAction, onSubmit, pending: actionPending || transitionPending };
}

export type ControlConfirm = { title: string; description?: string; confirmLabel?: string; confirmVariant?: ButtonProps["variant"] };

export function ControlActionButton({
  action,
  fields,
  children,
  success,
  confirm,
  variant = "outline",
  size = "sm",
  disabled,
  className,
}: {
  action: ControlAction;
  fields?: Record<string, string>;
  children: ReactNode;
  success?: string;
  confirm?: ControlConfirm;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  disabled?: boolean;
  className?: string;
}) {
  const { state, formAction, onSubmit, pending } = useControlAction(action);
  const errorText = useControlErrorText();
  const tc = useAdminTranslations("common");
  return (
    <form action={formAction} onSubmit={onSubmit} className={cn("flex flex-col items-start gap-2", className)}>
      {fields ? Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />) : null}
      {confirm ? (
        <ConfirmButton
          title={confirm.title}
          description={confirm.description}
          confirmLabel={confirm.confirmLabel ?? tc("confirm.confirm")}
          cancelLabel={tc("confirm.cancel")}
          closeLabel={tc("actions.close")}
          confirmVariant={confirm.confirmVariant}
          variant={variant}
          size={size}
          loading={pending}
          disabled={disabled}
        >
          {children}
        </ConfirmButton>
      ) : (
        <Button type="submit" variant={variant} size={size} loading={pending} disabled={disabled}>
          {children}
        </Button>
      )}
      <ActionMessage result={state} success={success} translate={errorText} />
    </form>
  );
}
