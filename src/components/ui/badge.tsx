import type { HTMLAttributes } from "react";
import { cn } from "@/lib/ui/cn";
import { statusMeta, type StatusKind, type Tone } from "@/lib/ui/status";

/** Farbpaare je Ton (Text auf weicher Flaeche; Kontrast >= 4.5:1, geprueft in tokens.test.ts). */
export const toneClasses: Record<Tone, string> = {
  neutral: "border-border bg-muted text-muted-foreground",
  info: "border-transparent bg-info-soft text-info",
  success: "border-transparent bg-success-soft text-success",
  warning: "border-transparent bg-warning-soft text-warning",
  danger: "border-transparent bg-danger-soft text-danger",
  accent: "border-transparent bg-accent-soft text-accent",
};

const dotClasses: Record<Tone, string> = {
  neutral: "bg-subtle",
  info: "bg-info",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  accent: "bg-accent",
};

export type BadgeProps = HTMLAttributes<HTMLSpanElement> & {
  tone?: Tone;
  /** Farbpunkt vor dem Text. */
  dot?: boolean;
};

export function Badge({ tone = "neutral", dot = false, className, children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs leading-5 font-medium whitespace-nowrap",
        toneClasses[tone],
        className,
      )}
      {...props}
    >
      {dot ? <span aria-hidden="true" className={cn("size-1.5 rounded-full", dotClasses[tone])} /> : null}
      {children}
    </span>
  );
}

export type StatusBadgeProps = {
  /** Art des Status (bestimmt Farbe und deutsche Bezeichnung). */
  kind: StatusKind;
  status: string;
  /**
   * Eigene Bezeichnung. Im Shop den uebersetzten Text uebergeben:
   * t(shopOrderStatusKey(status)) aus dem Namensraum "common". Ohne Angabe: deutsche Bezeichnung (Verwaltung).
   */
  label?: string;
  className?: string;
};

/** Farbcodierter Status fuer Bestellungen, Lieferantenbestellungen, Jobs, Zahlungen usw. */
export function StatusBadge({ kind, status, label, className }: StatusBadgeProps) {
  const meta = statusMeta(kind, status);
  return (
    <Badge tone={meta.tone} dot className={className} data-status={status}>
      {label ?? meta.label}
    </Badge>
  );
}
