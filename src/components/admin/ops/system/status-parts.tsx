import type { ReactNode } from "react";
import { Badge } from "@/components/ui";
import { cn } from "@/lib/ui/cn";

export type Health = "ok" | "warning" | "danger" | "neutral";

const TONE: Record<Health, "success" | "warning" | "danger" | "neutral"> = { ok: "success", warning: "warning", danger: "danger", neutral: "neutral" };

/** Statusanzeige mit Text (Bedeutung nie nur ueber die Farbe). */
export function HealthBadge({ health, children }: { health: Health; children: ReactNode }) {
  // Hinweise koennen ganze Saetze sein: umbrechen statt die Seite seitlich zu verbreitern.
  return (
    <Badge tone={TONE[health]} dot className="max-w-full whitespace-normal">
      {children}
    </Badge>
  );
}

/** Karte des Systemstatus mit Ueberschrift, Gesamtstatus und Wertliste. */
export function StatusCard({ title, health, healthLabel, children, className }: { title: string; health: Health; healthLabel: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 shadow-xs", className)} aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        <HealthBadge health={health}>{healthLabel}</HealthBadge>
      </div>
      {children}
    </section>
  );
}

export function ValueList({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      {items.map((item) => (
        <div key={item.label} className="contents">
          <dt className="text-muted-foreground">{item.label}</dt>
          <dd className="break-words text-foreground">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Fortschrittsbalken mit Text fuer Screenreader. */
export function ProgressBar({ percent, label }: { percent: number; label: string }) {
  const value = Math.min(Math.max(Math.round(percent), 0), 100);
  return (
    <div className="flex flex-col gap-2">
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-label={label}
        className="h-3 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}
