import type { InputHTMLAttributes, Ref, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/ui/cn";

/** Gemeinsames Aussehen aller Formularfelder (Rahmen mit 3:1-Kontrast, deutlicher Fokus, Fehlerzustand ueber aria-invalid). */
export const controlClasses =
  "block w-full rounded-md border border-border-strong bg-surface px-3.5 text-base text-foreground sm:text-sm " +
  "placeholder:text-subtle transition-[border-color,box-shadow] duration-150 " +
  "hover:border-foreground/70 focus-visible:border-ring focus-visible:outline-offset-0 " +
  "disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60 read-only:bg-muted " +
  "aria-[invalid=true]:border-danger aria-[invalid=true]:focus-visible:outline-danger";

export type InputProps = InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> };

export function Input({ className, type = "text", ref, ...props }: InputProps) {
  return <input ref={ref} type={type} className={cn(controlClasses, "h-11", className)} {...props} />;
}

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> };

export function Textarea({ className, rows = 4, ref, ...props }: TextareaProps) {
  return (
    <textarea ref={ref} rows={rows} className={cn(controlClasses, "min-h-24 resize-y py-2.5 leading-relaxed", className)} {...props} />
  );
}

export type SelectOption = { value: string; label: string; disabled?: boolean };

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  /** Optionen als Daten; alternativ <option>-Kinder uebergeben. */
  options?: SelectOption[];
  /** Leerer erster Eintrag, z. B. "Bitte waehlen". */
  placeholder?: string;
  ref?: Ref<HTMLSelectElement>;
  wrapperClassName?: string;
};

/** Natives Auswahlfeld - zuverlaessig auf Mobilgeraeten und mit Screenreadern. */
export function Select({ className, wrapperClassName, options, placeholder, children, ref, ...props }: SelectProps) {
  return (
    <span className={cn("relative block", wrapperClassName)}>
      <select ref={ref} className={cn(controlClasses, "h-11 appearance-none pr-10", className)} {...props}>
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options?.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </span>
  );
}
