"use client";

/**
 * Zweisprachige (de/it) Bausteine fuer Server Actions der Produktintelligenz: Formular-Hook, Fusszeile und
 * Aktionsschaltflaeche. Fehlercodes werden ueber den Namensraum "products" (errors.codes.*) uebersetzt.
 * Voraussetzung: <AdminIntlProvider namespaces={["products", ...]}> um die Komponenten.
 */
import { useCallback, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import { FormMessage } from "@/components/ui/alert";
import { Button, type ButtonProps } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/form-buttons";
import { useToast } from "@/components/ui/toast";
import { useAdminTranslations } from "@/i18n/admin-client";
import type { ActionResult } from "@/lib/ui/action";
import { cn } from "@/lib/ui/cn";

export type TFormAction<T = unknown> = (previous: ActionResult<T> | null, formData: FormData) => Promise<ActionResult<T>>;

/** Uebersetzt das Ergebnis einer fehlgeschlagenen Action in einen Satz der Verwaltungssprache. */
export function useActionErrorText(): (result: ActionResult<unknown>) => string {
  const t = useAdminTranslations("products");
  return useCallback(
    (result: ActionResult<unknown>) => {
      if (result.ok) return "";
      const formErrors = result.fieldErrors?._form;
      if (formErrors?.length) return formErrors.join(" ");
      const key = `errors.codes.${result.code}`;
      return t.has(key) ? t(key) : t("errors.fallback");
    },
    [t],
  );
}

export function useTAction<T = unknown>(action: TFormAction<T>, options: { successMessage?: string; toastErrors?: boolean; resetOnSuccess?: boolean; onSuccess?: (data: T) => void } = {}) {
  const [result, setResult] = useState<ActionResult<T> | null>(null);
  const [pending, startTransition] = useTransition();
  const { toast } = useToast();
  const errorText = useActionErrorText();
  const t = useAdminTranslations("products");
  const { successMessage, toastErrors, resetOnSuccess, onSuccess } = options;

  const run = useCallback(
    (formData: FormData, form?: HTMLFormElement) => {
      startTransition(async () => {
        let next: ActionResult<T>;
        try {
          next = await action(null, formData);
        } catch (error) {
          unstable_rethrow(error);
          next = { ok: false, code: "network" };
        }
        setResult(next);
        if (next.ok) {
          if (successMessage) toast({ title: successMessage, tone: "success" });
          if (resetOnSuccess) form?.reset();
          onSuccess?.(next.data);
        } else if (toastErrors) {
          toast({ title: errorText(next), tone: "danger" });
        }
      });
    },
    [action, successMessage, toastErrors, resetOnSuccess, onSuccess, toast, errorText],
  );

  const onSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = event.currentTarget;
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      run(new FormData(form, submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement ? submitter : undefined), form);
    },
    [run],
  );

  const error = (field: string): string | undefined => {
    const key = result && !result.ok ? result.fieldErrors?.[field]?.[0] : undefined;
    if (!key) return undefined;
    return t.has(`fieldErrors.${key}`) ? t(`fieldErrors.${key}`) : t("fieldErrors.invalid");
  };
  return { result, pending, run, onSubmit, error };
}

/** Meldung links, Schaltflaechen rechts. */
export function TFormFooter({
  result,
  pending,
  submitLabel,
  success,
  extra,
  className,
}: {
  result: ActionResult<unknown> | null;
  pending: boolean;
  submitLabel: string;
  success?: ReactNode;
  extra?: ReactNode;
  className?: string;
}) {
  const errorText = useActionErrorText();
  return (
    <div className={cn("flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between", className)}>
      <FormMessage tone={result && !result.ok ? "danger" : "success"} className="sm:max-w-md">
        {result ? (result.ok ? success : errorText(result)) : null}
      </FormMessage>
      <div className="flex flex-wrap items-center gap-3 sm:ml-auto">
        {extra}
        <Button type="submit" loading={pending}>
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}

export type TActionButtonProps = Omit<ButtonProps, "type" | "asChild" | "onClick" | "loading" | "title"> & {
  action: TFormAction;
  fields: Record<string, string>;
  confirm?: { title: ReactNode; description?: ReactNode; confirmLabel: string; cancelLabel: string; variant?: ButtonProps["variant"] };
  successMessage?: string;
  onSuccess?: (data: unknown) => void;
};

/** Schaltflaeche fuer eine Server Action ohne eigenes Formular; Ergebnis als Kurzmeldung. */
export function TActionButton({ action, fields, confirm, successMessage, onSuccess, children, variant = "outline", ...props }: TActionButtonProps) {
  const { pending, run } = useTAction(action, { successMessage, toastErrors: true, onSuccess });
  const execute = () => {
    const formData = new FormData();
    for (const [key, value] of Object.entries(fields)) formData.set(key, value);
    run(formData);
  };
  if (confirm) {
    return (
      <ConfirmButton
        title={confirm.title}
        description={confirm.description}
        confirmLabel={confirm.confirmLabel}
        cancelLabel={confirm.cancelLabel}
        confirmVariant={confirm.variant ?? "danger"}
        onConfirm={execute}
        variant={variant}
        loading={pending}
        {...props}
      >
        {children}
      </ConfirmButton>
    );
  }
  return (
    <Button variant={variant} loading={pending} onClick={execute} {...props}>
      {children}
    </Button>
  );
}
