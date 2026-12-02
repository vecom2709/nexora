import type { ReactNode } from "react";
import Form from "next/form";
import Link from "next/link";
import { Button, Skeleton, buttonVariants } from "@/components/ui";
import { cn } from "@/lib/ui/cn";

/** Filterleiste als GET-Formular: Filter stehen in der Adresse, sind teilbar und funktionieren ohne JavaScript. */
export function FilterBar({
  action,
  children,
  resetHref,
  label = "Filter",
  submitLabel = "Filtern",
  active = false,
}: {
  /** Zielpfad ohne Query. */
  action: string;
  children: ReactNode;
  /** Adresse ohne Filter; der Link erscheint nur bei aktivem Filter. */
  resetHref: string;
  label?: string;
  submitLabel?: string;
  active?: boolean;
}) {
  return (
    <Form action={action} role="search" aria-label={label} className="mb-5 rounded-xl border border-border bg-surface p-4 shadow-xs">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">{children}</div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" size="sm">
          {submitLabel}
        </Button>
        {active ? (
          <Link href={resetHref} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Filter zurücksetzen
          </Link>
        ) : null}
      </div>
    </Form>
  );
}

export type LinkTab = { href: string; label: string; active: boolean; count?: number };

/** Unternavigation eines Bereichs aus echten Links (aktiver Eintrag mit aria-current). */
export function LinkTabs({ items, label }: { items: LinkTab[]; label: string }) {
  return (
    <nav aria-label={label} className="mb-6 flex gap-1 overflow-x-auto border-b border-border">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.active ? "page" : undefined}
          className={cn(
            "-mb-px inline-flex h-11 shrink-0 items-center gap-2 border-b-2 px-4 text-sm font-medium whitespace-nowrap transition-colors duration-150",
            item.active ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {item.label}
          {item.count !== undefined && item.count > 0 ? (
            <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning tabular-nums">{item.count}</span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}

/** Abschnitt mit Ueberschrift innerhalb einer Detailseite. */
export function Section({
  title,
  description,
  actions,
  children,
  id,
  className,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-title` : undefined} className={cn("rounded-xl border border-border bg-surface shadow-xs", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-border px-5 py-4 sm:px-6">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={id ? `${id}-title` : undefined} className="text-base font-semibold text-foreground">
            {title}
          </h2>
          {description ? <p className="max-w-prose-wide text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-start gap-2">{actions}</div> : null}
      </div>
      <div className="p-5 sm:p-6">{children}</div>
    </section>
  );
}

/** Zeile "x Eintraege" ueber bzw. unter einer Tabelle. */
export function ResultCount({ total, noun, nounPlural }: { total: number; noun: string; nounPlural: string }) {
  return (
    <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">
      {new Intl.NumberFormat("de-DE").format(total)} {total === 1 ? noun : nounPlural}
    </p>
  );
}

/** Technischer Text (Fehlermeldung, Nutzdaten) in Festbreitenschrift mit Umbruch. */
export function CodeText({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("font-mono text-xs break-all whitespace-pre-wrap text-muted-foreground", className)}>{children}</span>;
}

/** Ladezustand einer Listenseite: Kopf, Filter, Tabellenzeilen. */
export function ListPageSkeleton({ rows = 8, withFilter = true, withStats = false }: { rows?: number; withFilter?: boolean; withStats?: boolean }) {
  return (
    <div role="status" aria-label="Inhalt wird geladen" aria-busy="true">
      <div className="mb-6 flex flex-col gap-2">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      {withStats ? (
        <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : null}
      {withFilter ? <Skeleton className="mb-5 h-32 rounded-xl" /> : null}
      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        <Skeleton className="h-11 rounded-none" />
        <div className="flex flex-col gap-3 p-4">
          {Array.from({ length: rows }, (_, index) => (
            <Skeleton key={index} className="h-6" />
          ))}
        </div>
      </div>
      <span className="sr-only">Inhalt wird geladen …</span>
    </div>
  );
}

/** Ladezustand einer Detailseite. */
export function DetailPageSkeleton() {
  return (
    <div role="status" aria-label="Inhalt wird geladen" aria-busy="true">
      <div className="mb-6 flex flex-col gap-2">
        <Skeleton className="h-4 w-56" />
        <Skeleton className="h-8 w-72" />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Skeleton className="h-80 rounded-xl lg:col-span-2" />
        <Skeleton className="h-80 rounded-xl" />
        <Skeleton className="h-56 rounded-xl lg:col-span-3" />
      </div>
      <span className="sr-only">Inhalt wird geladen …</span>
    </div>
  );
}
