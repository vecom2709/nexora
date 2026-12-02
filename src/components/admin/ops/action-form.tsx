"use client";

import { useActionState, useEffect, useRef, useTransition, type FormEvent, type ReactNode } from "react";
import { ActionMessage, Button, Checkbox, ConfirmButton, Field, Input, Select, Textarea, type ButtonProps, type SelectOption } from "@/components/ui";
import { fieldError, type ActionResult } from "@/lib/ui/action";
import { cn } from "@/lib/ui/cn";
import { opsErrorMessage } from "./error-text";

/** Signatur aller Server Actions dieses Bereichs (fuer useActionState). */
export type OpsAction = (previous: ActionResult<unknown> | null, formData: FormData) => Promise<ActionResult<unknown>>;

/**
 * Bindet eine Server Action an ein Formular, ohne dass React die Eingaben nach einem Fehler zuruecksetzt:
 * Mit JavaScript wird die Action in einer Transition aufgerufen, ohne JavaScript greift `action` des Formulars.
 */
export function useOpsAction(action: OpsAction) {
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

export type ConfirmConfig = {
  title: string;
  description?: string;
  confirmLabel?: string;
  /** Aussehen des Bestaetigen-Buttons; Standard "danger". */
  confirmVariant?: ButtonProps["variant"];
};

export type ActionButtonProps = {
  action: OpsAction;
  /** Versteckte Felder (z. B. { id }). Die Action prueft Berechtigung und Werte selbst. */
  fields?: Record<string, string>;
  children: ReactNode;
  /** Text nach Erfolg. */
  success?: string;
  /** Rueckfrage vor dem Absenden (gefaehrliche Aktionen). */
  confirm?: ConfirmConfig;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  disabled?: boolean;
  /** Meldung rechtsbuendig (Tabellenzeilen) oder linksbuendig. */
  align?: "start" | "end";
  className?: string;
};

/** Einzelne Schaltflaeche, die eine Server Action ausloest und deren Ergebnis darunter anzeigt. */
export function ActionButton({ action, fields, children, success, confirm, variant = "outline", size = "sm", disabled, align = "start", className }: ActionButtonProps) {
  const { state, formAction, onSubmit, pending } = useOpsAction(action);
  return (
    <form action={formAction} onSubmit={onSubmit} className={cn("flex flex-col gap-2", align === "end" ? "items-end" : "items-start", className)}>
      {fields ? Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />) : null}
      {confirm ? (
        <ConfirmButton
          title={confirm.title}
          description={confirm.description}
          confirmLabel={confirm.confirmLabel}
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
      <ActionMessage result={state} success={success} translate={opsErrorMessage} className={align === "end" ? "text-left" : undefined} />
    </form>
  );
}

export type ConfigField =
  | {
      kind: "text" | "email" | "url" | "password" | "date";
      name: string;
      label: string;
      hint?: string;
      required?: boolean;
      placeholder?: string;
      defaultValue?: string;
      autoComplete?: string;
      maxLength?: number;
      /** Schluessel von Feldern nebeneinander: gleiche Zeile ab mittlerer Breite. */
      half?: boolean;
    }
  | { kind: "textarea"; name: string; label: string; hint?: string; required?: boolean; placeholder?: string; defaultValue?: string; maxLength?: number; rows?: number; half?: boolean }
  | { kind: "select"; name: string; label: string; hint?: string; required?: boolean; options: SelectOption[]; placeholder?: string; defaultValue?: string; half?: boolean }
  | { kind: "checkbox"; name: string; label: string; hint?: string; defaultChecked?: boolean; half?: boolean };

export type ConfigFormProps = {
  action: OpsAction;
  /** Versteckte Felder (z. B. { id }). */
  hidden?: Record<string, string>;
  fields: ConfigField[];
  submitLabel: string;
  success?: string;
  confirm?: ConfirmConfig;
  submitVariant?: ButtonProps["variant"];
  /** Formular nach Erfolg leeren (z. B. "Mitarbeiter anlegen"). */
  resetOnSuccess?: boolean;
  disabled?: boolean;
  className?: string;
};

/**
 * Kleines, per Daten beschriebenes Formular mit Server Action: Feldfehler stehen am Feld,
 * die Gesamtmeldung darunter. Fuer die vielen kurzen Verwaltungsformulare dieses Bereichs.
 */
export function ConfigForm({ action, hidden, fields, submitLabel, success, confirm, submitVariant = "primary", resetOnSuccess = false, disabled, className }: ConfigFormProps) {
  const { state, formAction, onSubmit, pending } = useOpsAction(action);
  const formRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (resetOnSuccess && state?.ok) formRef.current?.reset();
  }, [resetOnSuccess, state]);

  return (
    <form ref={formRef} action={formAction} onSubmit={onSubmit} className={cn("flex flex-col gap-5", className)} noValidate>
      {hidden ? Object.entries(hidden).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />) : null}
      <div className="grid grid-cols-1 gap-x-5 gap-y-4 md:grid-cols-2">
        {fields.map((field) => {
          const span = field.half ? undefined : "md:col-span-2";
          const error = fieldError(state, field.name);
          if (field.kind === "checkbox") {
            return (
              <Checkbox key={field.name} name={field.name} label={field.label} description={field.hint} defaultChecked={field.defaultChecked} error={error} className={span} />
            );
          }
          return (
            <Field key={field.name} label={field.label} hint={field.hint} error={error} required={field.required} className={span}>
              {field.kind === "select" ? (
                <Select name={field.name} options={field.options} placeholder={field.placeholder} defaultValue={field.defaultValue ?? ""} />
              ) : field.kind === "textarea" ? (
                <Textarea name={field.name} placeholder={field.placeholder} defaultValue={field.defaultValue} maxLength={field.maxLength} rows={field.rows ?? 3} />
              ) : (
                <Input
                  type={field.kind}
                  name={field.name}
                  placeholder={field.placeholder}
                  defaultValue={field.defaultValue}
                  autoComplete={field.autoComplete ?? "off"}
                  maxLength={field.maxLength}
                />
              )}
            </Field>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {confirm ? (
          <ConfirmButton
            title={confirm.title}
            description={confirm.description}
            confirmLabel={confirm.confirmLabel}
            confirmVariant={confirm.confirmVariant}
            variant={submitVariant}
            loading={pending}
            disabled={disabled}
          >
            {submitLabel}
          </ConfirmButton>
        ) : (
          <Button type="submit" variant={submitVariant} loading={pending} disabled={disabled}>
            {submitLabel}
          </Button>
        )}
      </div>
      <ActionMessage result={state} success={success} translate={opsErrorMessage} />
    </form>
  );
}
