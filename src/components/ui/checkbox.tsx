import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/ui/cn";
import { toMessages } from "./field";

const boxClasses =
  "size-5 shrink-0 rounded-xs border border-border-strong bg-surface accent-accent " +
  "disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:outline-2 aria-[invalid=true]:outline-danger";

export type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "children"> & {
  /** Beschriftung; darf Links enthalten (z. B. AGB). */
  label: ReactNode;
  description?: ReactNode;
  error?: string | string[] | null;
  ref?: Ref<HTMLInputElement>;
};

/** Natives Kontrollkaestchen mit grosser Klickflaeche, Beschreibung und Fehlertext. */
export function Checkbox({ label, description, error, className, id, ref, ...props }: CheckboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descriptionId = `${inputId}-description`;
  const errorId = `${inputId}-error`;
  const messages = toMessages(error);
  const invalid = messages.length > 0;
  const describedBy = [description ? descriptionId : undefined, invalid ? errorId : undefined].filter(Boolean).join(" ") || undefined;

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div className="flex items-start gap-3">
        <input
          ref={ref}
          id={inputId}
          type="checkbox"
          className={cn(boxClasses, "mt-0.5")}
          aria-describedby={describedBy}
          aria-invalid={invalid ? true : undefined}
          {...props}
        />
        <div className="min-w-0 text-sm leading-6">
          <label htmlFor={inputId} className="text-foreground">
            {label}
            {props.required ? (
              <span aria-hidden="true" className="ml-0.5 text-danger">
                *
              </span>
            ) : null}
          </label>
          {description ? (
            <p id={descriptionId} className="text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
      </div>
      {invalid ? (
        <p id={errorId} className="pl-8 text-sm font-medium text-danger">
          {messages.join(" ")}
        </p>
      ) : null}
    </div>
  );
}

export type RadioOption = { value: string; label: ReactNode; description?: ReactNode; disabled?: boolean };

export type RadioGroupProps = {
  /** Gruppenbeschriftung (legend). */
  legend: ReactNode;
  hideLegend?: boolean;
  name: string;
  options: RadioOption[];
  /** Unkontrolliert (Formular) ... */
  defaultValue?: string;
  /** ... oder kontrolliert. */
  value?: string;
  onValueChange?: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  error?: string | string[] | null;
  /** "cards": jede Option als umrandete Karte (z. B. Versandarten). */
  variant?: "plain" | "cards";
  className?: string;
};

/** Gruppe nativer Radiobuttons in fieldset/legend - Pfeiltasten und Screenreader funktionieren ohne Zusatzcode. */
export function RadioGroup({
  legend,
  hideLegend,
  name,
  options,
  defaultValue,
  value,
  onValueChange,
  required,
  disabled,
  error,
  variant = "plain",
  className,
}: RadioGroupProps) {
  const groupId = useId();
  const errorId = `${groupId}-error`;
  const messages = toMessages(error);
  const invalid = messages.length > 0;

  return (
    <fieldset
      className={cn("flex min-w-0 flex-col gap-2", className)}
      aria-describedby={invalid ? errorId : undefined}
      disabled={disabled}
    >
      <legend className={cn("mb-2 text-sm font-medium text-foreground", hideLegend && "sr-only")}>
        {legend}
        {required ? (
          <span aria-hidden="true" className="ml-0.5 text-danger">
            *
          </span>
        ) : null}
      </legend>
      {options.map((option, index) => {
        const optionId = `${groupId}-${index}`;
        const descriptionId = option.description ? `${optionId}-description` : undefined;
        return (
          <label
            key={option.value}
            htmlFor={optionId}
            className={cn(
              "flex items-start gap-3 text-sm leading-6",
              variant === "cards" &&
                "rounded-lg border border-border bg-surface p-4 transition-colors duration-150 hover:border-border-strong has-checked:border-accent has-checked:bg-accent-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
              option.disabled && "cursor-not-allowed opacity-60",
            )}
          >
            <input
              id={optionId}
              type="radio"
              name={name}
              value={option.value}
              className={cn(
                "mt-0.5 size-5 shrink-0 accent-accent disabled:cursor-not-allowed",
                variant === "cards" && "focus-visible:outline-none",
              )}
              required={required}
              disabled={option.disabled}
              // aria-invalid ist fuer die Rolle radio nicht vorgesehen; die Fehlermeldung wird je Option ueber
              // aria-describedby erreichbar, die Kasse fokussiert bei Gruppenfehlern die erste Option.
              aria-describedby={[descriptionId, invalid ? errorId : undefined].filter(Boolean).join(" ") || undefined}
              data-invalid={invalid ? "true" : undefined}
              {...(value !== undefined
                ? { checked: value === option.value, onChange: () => onValueChange?.(option.value) }
                : {
                    defaultChecked: defaultValue === option.value,
                    onChange: onValueChange ? () => onValueChange(option.value) : undefined,
                  })}
            />
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-foreground">{option.label}</span>
              {option.description ? (
                <span id={descriptionId} className="block text-muted-foreground">
                  {option.description}
                </span>
              ) : null}
            </span>
          </label>
        );
      })}
      {invalid ? (
        <p id={errorId} className="text-sm font-medium text-danger">
          {messages.join(" ")}
        </p>
      ) : null}
    </fieldset>
  );
}
