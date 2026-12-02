import type { ReactNode } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui";
import type { PaginationLabels } from "@/components/ui";
import type { AdminTranslator } from "@/i18n/admin";
import { cn } from "@/lib/ui/cn";

/** Kleine Bausteine der Verwaltungsseiten dieses Bereichs (Server Components). */

export const linkClass = "rounded-xs font-medium text-accent underline-offset-4 hover:underline";

/** Kennzahl mit optionaler Kennzeichnung (unbekannt, Prognose, nicht verbunden). */
export function Metric({
  label,
  value,
  hint,
  tone = "default",
  badge,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "default" | "muted" | "danger" | "success";
  badge?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-surface p-4 shadow-xs", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        {badge}
      </div>
      <p
        className={cn(
          "text-xl leading-tight font-semibold tracking-tight tabular-nums",
          tone === "muted" ? "text-muted-foreground" : tone === "danger" ? "text-danger" : tone === "success" ? "text-success" : "text-foreground",
        )}
      >
        {value}
      </p>
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function ForecastBadge({ label }: { label: string }) {
  return (
    <Badge tone="info" dot>
      {label}
    </Badge>
  );
}

/** Filter als Links (funktioniert ohne JavaScript). */
export function FilterLinks({ label, items }: { label: string; items: { href: string; label: string; active: boolean }[] }) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1 rounded-lg border border-border bg-surface p-1">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.active ? "page" : undefined}
          className={cn(
            "inline-flex h-9 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors duration-150",
            item.active ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

/** Uebersetzte Beschriftungen fuer die Blaetterleiste. */
export function paginationLabels(tc: AdminTranslator, pages: number): PaginationLabels {
  return {
    label: tc("pagination.label"),
    previous: tc("pagination.previous"),
    next: tc("pagination.next"),
    page: (page) => tc("pagination.pageOf", { page, pages }),
    current: (page) => tc("pagination.pageOf", { page, pages }),
  };
}

export function Unavailable({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground">{text}</p>;
}

export function severityTone(severity: string): "info" | "warning" | "danger" | "neutral" {
  return severity === "critical" ? "danger" : severity === "warning" ? "warning" : severity === "info" ? "info" : "neutral";
}
