"use client";

import { useState, type AriaAttributes, type ChangeEvent } from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/ui/cn";

export type QuantityStepperLabels = { quantity: string; increase: string; decrease: string };

export type QuantityStepperProps = {
  /** Kontrolliert ... */
  value?: number;
  /** ... oder unkontrolliert (Wert geht ueber `name` ins Formular). */
  defaultValue?: number;
  onValueChange?: (value: number) => void;
  min?: number;
  /** null/undefined = keine Obergrenze (z. B. CartLine.maxQuantity). */
  max?: number | null;
  name?: string;
  id?: string;
  disabled?: boolean;
  /** Shop: Texte aus "common" (a11y.quantity / increaseQuantity / decreaseQuantity). */
  labels?: QuantityStepperLabels;
  size?: "sm" | "md";
  "aria-describedby"?: string;
  "aria-invalid"?: AriaAttributes["aria-invalid"];
  className?: string;
};

function clamp(value: number, min: number, max: number | null | undefined): number {
  const upper = typeof max === "number" ? Math.max(min, max) : Number.MAX_SAFE_INTEGER;
  return Math.min(Math.max(value, min), upper);
}

const stepButton =
  "inline-flex h-full items-center justify-center text-foreground transition-colors duration-150 hover:bg-muted disabled:pointer-events-none disabled:opacity-40";

/** Mengenwahl mit Minus/Plus und direkt editierbarem Zahlenfeld. */
export function QuantityStepper({
  value,
  defaultValue = 1,
  onValueChange,
  min = 1,
  max,
  name,
  id,
  disabled = false,
  labels = { quantity: "Menge", increase: "Menge erhöhen", decrease: "Menge verringern" },
  size = "md",
  className,
  ...aria
}: QuantityStepperProps) {
  const [internal, setInternal] = useState(() => clamp(defaultValue, min, max));
  // Waehrend der Eingabe darf das Feld kurz leer sein; uebernommen wird beim Verlassen.
  const [draft, setDraft] = useState<string | null>(null);
  const current = clamp(value ?? internal, min, max);

  const commit = (next: number) => {
    const clamped = clamp(Number.isFinite(next) ? Math.trunc(next) : min, min, max);
    setDraft(null);
    if (value === undefined) setInternal(clamped);
    if (clamped !== current) onValueChange?.(clamped);
  };

  const onInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const digits = event.target.value.replace(/[^\d]/g, "");
    setDraft(digits);
    if (digits !== "") {
      const parsed = clamp(Number(digits), min, max);
      if (value === undefined) setInternal(parsed);
      if (parsed !== current) onValueChange?.(parsed);
    }
  };

  const atMin = current <= min;
  const atMax = typeof max === "number" && current >= max;

  return (
    <div
      className={cn(
        "inline-grid grid-cols-[auto_1fr_auto] items-stretch overflow-hidden rounded-md border border-border-strong bg-surface",
        size === "md" ? "h-11 w-32" : "h-9 w-28",
        disabled && "opacity-60",
        className,
      )}
    >
      <button
        type="button"
        aria-label={labels.decrease}
        disabled={disabled || atMin}
        onClick={() => commit(current - 1)}
        className={cn(stepButton, size === "md" ? "w-10" : "w-9")}
      >
        <Minus aria-hidden="true" className="size-4" />
      </button>
      <input
        id={id}
        name={name}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        aria-label={id ? undefined : labels.quantity}
        disabled={disabled}
        value={draft ?? String(current)}
        onChange={onInputChange}
        onBlur={() => commit(draft === null || draft === "" ? current : Number(draft))}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") {
            event.preventDefault();
            commit(current + 1);
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            commit(current - 1);
          }
        }}
        className="w-full min-w-0 border-x border-border bg-transparent text-center text-sm font-medium text-foreground tabular-nums focus-visible:outline-offset-[-2px]"
        {...aria}
      />
      <button
        type="button"
        aria-label={labels.increase}
        disabled={disabled || atMax}
        onClick={() => commit(current + 1)}
        className={cn(stepButton, size === "md" ? "w-10" : "w-9")}
      >
        <Plus aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}
