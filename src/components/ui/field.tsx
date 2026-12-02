import { cloneElement, useId, type AriaAttributes, type LabelHTMLAttributes, type ReactElement, type ReactNode } from "react";
import { cn } from "@/lib/ui/cn";

export type LabelProps = LabelHTMLAttributes<HTMLLabelElement> & {
  required?: boolean;
  /** Zusatz fuer freiwillige Felder, z. B. "optional". */
  optionalLabel?: string;
};

export function Label({ className, children, required, optionalLabel, ...props }: LabelProps) {
  return (
    <label className={cn("block text-sm font-medium text-foreground", className)} {...props}>
      {children}
      {required ? (
        <span aria-hidden="true" className="ml-0.5 text-danger">
          *
        </span>
      ) : null}
      {!required && optionalLabel ? <span className="ml-1.5 font-normal text-subtle">({optionalLabel})</span> : null}
    </label>
  );
}

/** Fehlermeldungen vereinheitlichen: string | string[] | null -> string[]. */
export function toMessages(error: string | string[] | null | undefined): string[] {
  if (!error) return [];
  return (Array.isArray(error) ? error : [error]).filter((message) => message.length > 0);
}

type ControlProps = {
  id?: string;
  required?: boolean;
  "aria-describedby"?: string;
  "aria-invalid"?: AriaAttributes["aria-invalid"];
};

export type FieldProps = {
  label: ReactNode;
  /** Hinweis unter dem Feld. */
  hint?: ReactNode;
  /** Fehlermeldung(en), z. B. `result.fieldErrors?.email`. */
  error?: string | string[] | null;
  required?: boolean;
  optionalLabel?: string;
  /** Beschriftung nur fuer Screenreader. */
  hideLabel?: boolean;
  className?: string;
  /** Genau ein Formularelement (Input, Textarea, Select, QuantityStepper ...). */
  children: ReactElement<ControlProps>;
};

/**
 * Beschriftung + Feld + Hinweis + Fehler, korrekt verknuepft:
 * setzt am Kind id, aria-describedby, aria-invalid und required.
 */
export function Field({ label, hint, error, required, optionalLabel, hideLabel, className, children }: FieldProps) {
  const generatedId = useId();
  const id = children.props.id ?? generatedId;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const messages = toMessages(error);
  const invalid = messages.length > 0;

  const describedBy =
    [children.props["aria-describedby"], hint ? hintId : undefined, invalid ? errorId : undefined].filter(Boolean).join(" ") ||
    undefined;

  const control = cloneElement(children, {
    id,
    required: children.props.required ?? required,
    "aria-describedby": describedBy,
    "aria-invalid": invalid ? true : children.props["aria-invalid"],
  });

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id} required={required} optionalLabel={optionalLabel} className={hideLabel ? "sr-only" : undefined}>
        {label}
      </Label>
      {control}
      {hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {invalid ? (
        <p id={errorId} className="text-sm font-medium text-danger">
          {messages.join(" ")}
        </p>
      ) : null}
    </div>
  );
}
