"use client";

import { useActionState, useEffect, useRef, useTransition, type FormEvent, type ReactNode } from "react";
import { ActionMessage, Button, Checkbox, ConfirmButton, Field, Input, Select, Textarea, type ButtonProps, type SelectOption } from "@/components/ui";
import { useAdminTranslations } from "@/i18n/admin-client";
import type { ActionResult } from "@/lib/ui/action";
import { cn } from "@/lib/ui/cn";

/**
 * Formulare und Aktionsschaltflaechen der zweisprachigen Verwaltungsseiten (Betrieb, Einrichtung, Benutzer,
 * Einstellungen). Beschriftungen kommen fertig uebersetzt vom Server; Fehlercodes und Feldfehler uebersetzt
 * diese Komponente ueber den Namensraum "ops" (actionErrors.*, validation.*). Voraussetzung: umgebender
 * <AdminIntlProvider namespaces={["ops", ...]}>.
 */

/** Server Action eines Formulars; der Vorzustand ist bewusst offen typisiert (jede ActionResult-Variante passt). */
export type I18nAction = (previous: ActionResult<never> | null, formData: FormData) => Promise<ActionResult<unknown>>;

const COMMON_ERROR_KEYS: Record<string, string> = {
  forbidden: "errors.forbidden",
  unauthenticated: "errors.unauthenticated",
  mfa_required: "errors.mfaRequired",
  not_found: "errors.notFound",
  validation: "errors.validation",
  invalid_input: "errors.validation",
  internal: "errors.internal",
  rate_limited: "errors.rateLimited",
  control_blocked: "errors.controlBlocked",
};

/** Codes, bei denen die technische Detailmeldung (z. B. Ursache einer gescheiterten Sicherung) mit angezeigt wird. */
const DETAIL_CODES = new Set(["backup_failed", "stripe_error", "email_send_failed", "weak_password"]);

/** Uebersetzt Fehlercodes einer Server Action (zuerst ops.actionErrors, dann common.errors). */
export function useActionErrorText(): (code: string, message?: string) => string {
  const t = useAdminTranslations("ops");
  const common = useAdminTranslations("common");
  return (code, message) => {
    const own = `actionErrors.${code}`;
    if (t.has(own)) return message && message !== code && DETAIL_CODES.has(code) ? `${t(own)} (${message})` : t(own);
    const generic = COMMON_ERROR_KEYS[code];
    if (generic && common.has(generic)) return common(generic);
    if (message && message !== code) return message;
    return common("errors.internal");
  };
}

/** Uebersetzt einen Feldfehler (Schluessel validation.* aus den Eingabeschemas). */
export function useFieldErrorText(): (message: string | undefined) => string | undefined {
  const t = useAdminTranslations("ops");
  return (message) => {
    if (!message) return undefined;
    return t.has(message) ? t(message) : t("validation.invalid");
  };
}

/**
 * Ersetzt [schluessel] durch Werte aus den Rueckgabedaten der Action. Eckige statt geschweifter Klammern,
 * weil die Vorlage vorher durch den ICU-Uebersetzer laeuft (dort waere {x} ein Pflicht-Platzhalter).
 */
export function fillTemplate(template: string | undefined, data: unknown): string | undefined {
  if (!template) return undefined;
  const values = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  return template.replace(/\[(\w+)\]/g, (_, key: string) => (values[key] === undefined || values[key] === null ? "" : String(values[key])));
}

type LooseAction = (previous: ActionResult<unknown> | null, formData: FormData) => Promise<ActionResult<unknown>>;

function useI18nAction(action: I18nAction) {
  const [state, formAction, actionPending] = useActionState(action as unknown as LooseAction, null);
  const [transitionPending, startTransition] = useTransition();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    startTransition(() => formAction(data));
  };
  return { state, formAction, onSubmit, pending: actionPending || transitionPending };
}

export type I18nConfirm = { title: string; description?: string; confirmLabel?: string; cancelLabel?: string; confirmVariant?: ButtonProps["variant"] };

export type I18nField =
  | {
      kind: "text" | "email" | "url" | "password" | "tel";
      name: string;
      label: string;
      hint?: string;
      required?: boolean;
      placeholder?: string;
      defaultValue?: string;
      autoComplete?: string;
      maxLength?: number;
      inputMode?: "text" | "decimal" | "numeric" | "email" | "tel" | "url";
      half?: boolean;
      /** Einheit hinter dem Feld, z. B. "EUR" oder "%". */
      suffix?: string;
    }
  | { kind: "textarea"; name: string; label: string; hint?: string; required?: boolean; defaultValue?: string; maxLength?: number; rows?: number; half?: boolean }
  | { kind: "select"; name: string; label: string; hint?: string; required?: boolean; options: SelectOption[]; defaultValue?: string; placeholder?: string; half?: boolean }
  | { kind: "checkbox"; name: string; label: string; hint?: string; defaultChecked?: boolean; half?: boolean }
  | { kind: "heading"; name: string; label: string; hint?: string };

export type I18nFormProps = {
  action: I18nAction;
  fields: I18nField[];
  hidden?: Record<string, string>;
  submitLabel: string;
  success?: string;
  confirm?: I18nConfirm;
  submitVariant?: ButtonProps["variant"];
  resetOnSuccess?: boolean;
  disabled?: boolean;
  /** Hinweis neben der Schaltflaeche (z. B. warum das Formular gesperrt ist). */
  note?: ReactNode;
  className?: string;
  /** Erfolgstext mit Platzhaltern aus den Rueckgabedaten, z. B. "Gesendet an [to]." (Vorrang vor success). */
  successTemplate?: string;
};

/** Kleines, per Daten beschriebenes Formular mit Server Action, Feldfehlern am Feld und Gesamtmeldung. */
export function I18nForm({ action, fields, hidden, submitLabel, success, confirm, submitVariant = "primary", resetOnSuccess, disabled, note, className, successTemplate }: I18nFormProps) {
  const { state, formAction, onSubmit, pending } = useI18nAction(action);
  const errorText = useActionErrorText();
  const fieldText = useFieldErrorText();
  const formRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (resetOnSuccess && state?.ok) formRef.current?.reset();
  }, [resetOnSuccess, state]);

  const fieldError = (name: string) => (state && !state.ok ? fieldText(state.fieldErrors?.[name]?.[0]) : undefined);
  const successText = state?.ok ? (fillTemplate(successTemplate, state.data) ?? success) : success;

  return (
    <form ref={formRef} action={formAction} onSubmit={onSubmit} className={cn("flex flex-col gap-5", className)} noValidate>
      {hidden ? Object.entries(hidden).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />) : null}
      <fieldset disabled={disabled} className="grid grid-cols-1 gap-x-5 gap-y-4 md:grid-cols-2">
        {fields.map((field) => {
          if (field.kind === "heading") {
            return (
              <div key={field.name} className="pt-2 md:col-span-2">
                <h3 className="text-sm font-semibold text-foreground">{field.label}</h3>
                {field.hint ? <p className="mt-1 text-sm text-muted-foreground">{field.hint}</p> : null}
              </div>
            );
          }
          const span = field.half ? undefined : "md:col-span-2";
          const error = fieldError(field.name);
          if (field.kind === "checkbox") {
            return <Checkbox key={field.name} name={field.name} label={field.label} description={field.hint} defaultChecked={field.defaultChecked} error={error} className={span} />;
          }
          return (
            <Field key={field.name} label={field.label} hint={field.hint} error={error} required={field.required} className={span}>
              {field.kind === "select" ? (
                <Select name={field.name} options={field.options} placeholder={field.placeholder} defaultValue={field.defaultValue ?? ""} />
              ) : field.kind === "textarea" ? (
                <Textarea name={field.name} defaultValue={field.defaultValue} maxLength={field.maxLength} rows={field.rows ?? 3} />
              ) : (
                <div className="flex items-center gap-2">
                  <Input
                    type={field.kind}
                    name={field.name}
                    placeholder={field.placeholder}
                    defaultValue={field.defaultValue}
                    autoComplete={field.autoComplete ?? "off"}
                    maxLength={field.maxLength}
                    inputMode={field.inputMode}
                  />
                  {field.suffix ? <span className="shrink-0 text-sm text-muted-foreground">{field.suffix}</span> : null}
                </div>
              )}
            </Field>
          );
        })}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        {confirm ? (
          <ConfirmButton
            title={confirm.title}
            description={confirm.description}
            confirmLabel={confirm.confirmLabel}
            cancelLabel={confirm.cancelLabel}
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
        {note ? <span className="text-sm text-muted-foreground">{note}</span> : null}
      </div>
      <ActionMessage result={state} success={successText} translate={errorText} />
    </form>
  );
}

export type I18nActionButtonProps = {
  action: I18nAction;
  fields?: Record<string, string>;
  children: ReactNode;
  success?: string;
  successTemplate?: string;
  confirm?: I18nConfirm;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  disabled?: boolean;
  align?: "start" | "end";
  className?: string;
};

/** Einzelne Schaltflaeche, die eine Server Action ausloest und das Ergebnis darunter anzeigt. */
export function I18nActionButton({ action, fields, children, success, successTemplate, confirm, variant = "outline", size = "sm", disabled, align = "start", className }: I18nActionButtonProps) {
  const { state, formAction, onSubmit, pending } = useI18nAction(action);
  const errorText = useActionErrorText();
  const successText = state?.ok ? (fillTemplate(successTemplate, state.data) ?? success) : success;
  return (
    <form action={formAction} onSubmit={onSubmit} className={cn("flex flex-col gap-2", align === "end" ? "items-end" : "items-start", className)}>
      {fields ? Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />) : null}
      {confirm ? (
        <ConfirmButton
          title={confirm.title}
          description={confirm.description}
          confirmLabel={confirm.confirmLabel}
          cancelLabel={confirm.cancelLabel}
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
      <ActionMessage result={state} success={successText} translate={errorText} className={align === "end" ? "text-right" : undefined} />
    </form>
  );
}
