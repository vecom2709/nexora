import type { ReactNode } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/ui/cn";
import type { Tone } from "@/lib/ui/status";

export type DataListItem = { label: ReactNode; value: ReactNode; key?: string };

export type DataListProps = {
  items: DataListItem[];
  /** "rows": Bezeichnung links, Wert rechts; "stacked": untereinander; "grid": mehrspaltige Kacheln. */
  layout?: "rows" | "stacked" | "grid";
  className?: string;
};

/** Bezeichnung-Wert-Liste (dl), z. B. Bestelldetails oder Firmenangaben. */
export function DataList({ items, layout = "rows", className }: DataListProps) {
  return (
    <dl
      className={cn(
        "text-sm",
        layout === "rows" && "divide-y divide-border",
        layout === "stacked" && "flex flex-col gap-4",
        layout === "grid" && "grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3",
        className,
      )}
    >
      {items.map((item, index) => (
        <div
          key={item.key ?? index}
          className={cn(layout === "rows" ? "flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3" : "flex flex-col gap-1")}
        >
          <dt className="text-muted-foreground">{item.label}</dt>
          <dd className={cn("font-medium text-foreground", layout === "rows" && "text-right")}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export type StatDelta = {
  /** Fertig formatierter Text, z. B. "+12,4 %". */
  value: string;
  direction: "up" | "down" | "flat";
  /** Bewertung der Veraenderung; Standard: up = success, down = danger, flat = neutral. */
  tone?: Tone;
  /** Erlaeuterung fuer Screenreader und als Zusatz, z. B. "gegenueber Vormonat". */
  label?: string;
};

export type StatProps = {
  label: ReactNode;
  /** Fertig formatierter Wert (z. B. formatMoney(...)). */
  value: ReactNode;
  hint?: ReactNode;
  delta?: StatDelta;
  icon?: ReactNode;
  className?: string;
};

const deltaTone: Record<Tone, string> = {
  neutral: "text-muted-foreground",
  info: "text-info",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  accent: "text-accent",
};

/** Kennzahl-Kachel fuer Uebersichten. */
export function Stat({ label, value, hint, delta, icon, className }: StatProps) {
  const DeltaIcon = delta ? (delta.direction === "up" ? ArrowUpRight : delta.direction === "down" ? ArrowDownRight : ArrowRight) : null;
  const tone: Tone = delta?.tone ?? (delta?.direction === "up" ? "success" : delta?.direction === "down" ? "danger" : "neutral");
  return (
    <div className={cn("flex flex-col gap-3 rounded-xl border border-border bg-surface p-5 shadow-xs", className)}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        {icon ? (
          <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4">
            {icon}
          </span>
        ) : null}
      </div>
      <p className="text-2xl leading-tight font-semibold tracking-tight text-foreground tabular-nums">{value}</p>
      {delta || hint ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          {delta && DeltaIcon ? (
            <span className={cn("inline-flex items-center gap-1 font-medium", deltaTone[tone])}>
              <DeltaIcon aria-hidden="true" className="size-4" />
              {delta.value}
              {delta.label ? <span className="font-normal text-muted-foreground">{delta.label}</span> : null}
            </span>
          ) : null}
          {hint ? <span className="text-muted-foreground">{hint}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
