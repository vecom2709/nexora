import type { ReactNode } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Pagination } from "@/components/ui/navigation";
import { cn } from "@/lib/ui/cn";
import { pageCountOf } from "@/lib/ui/pagination";
import { hrefWithParams } from "./lib/forms";

/**
 * Filterleiste einer Liste: gewoehnliches GET-Formular (funktioniert ohne JavaScript, Filter stehen in der
 * Adresse und lassen sich teilen). Die Felder werden als Kinder uebergeben.
 */
export function FilterForm({
  action,
  children,
  hasFilters,
  label = "Liste filtern",
}: {
  /** Pfad der Liste; "Zuruecksetzen" fuehrt dorthin. */
  action: string;
  children: ReactNode;
  /** true, wenn gerade ein Filter gesetzt ist (zeigt "Zuruecksetzen"). */
  hasFilters: boolean;
  label?: string;
}) {
  return (
    <form
      method="get"
      action={action}
      role="search"
      aria-label={label}
      className="mb-4 flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 lg:flex-row lg:flex-wrap lg:items-end"
    >
      {children}
      <div className="flex items-center gap-2">
        <Button type="submit" variant="secondary">
          <Search aria-hidden="true" className="size-4" />
          Filtern
        </Button>
        {hasFilters ? (
          <Link href={action} className={buttonVariants({ variant: "ghost" })}>
            Zurücksetzen
          </Link>
        ) : null}
      </div>
    </form>
  );
}

/** Trefferzahl und Blaetterleiste unter einer Liste. */
export function ListFooter({
  total,
  page,
  pageSize,
  basePath,
  params,
  noun,
}: {
  total: number;
  page: number;
  pageSize: number;
  basePath: string;
  /** Aktive Filter; werden in die Seitenlinks uebernommen. */
  params: Record<string, string | undefined>;
  /** [Einzahl, Mehrzahl], z. B. ["Bestellung", "Bestellungen"]. */
  noun: [string, string];
}) {
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  return (
    <div className="mt-4 flex flex-col items-center justify-between gap-3 sm:flex-row">
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {total === 0 ? `Keine ${noun[1]}` : `${first}–${last} von ${total} ${total === 1 ? noun[0] : noun[1]}`}
      </p>
      <Pagination
        page={page}
        pageCount={pageCountOf(total, pageSize)}
        hrefFor={(target) => hrefWithParams(basePath, { ...params, page: target > 1 ? target : undefined })}
      />
    </div>
  );
}

export type LinkTab = { key: string; label: ReactNode; href: string; badge?: ReactNode };

/**
 * Reiter als Links (der aktive Reiter steht in der Adresse). So bleibt der Reiter nach dem Speichern und
 * beim Neuladen erhalten, und jeder Reiter laesst sich direkt verlinken.
 */
export function LinkTabs({ tabs, active, label }: { tabs: LinkTab[]; active: string; label: string }) {
  return (
    <nav aria-label={label} className="mb-6 flex gap-1 overflow-x-auto border-b border-border">
      {tabs.map((tab) => {
        const selected = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            scroll={false}
            aria-current={selected ? "page" : undefined}
            className={cn(
              "relative -mb-px inline-flex h-11 shrink-0 items-center gap-2 border-b-2 border-transparent px-4 text-sm font-medium whitespace-nowrap text-muted-foreground",
              "transition-colors duration-150 hover:text-foreground",
              selected && "border-accent text-foreground",
            )}
          >
            {tab.label}
            {tab.badge}
          </Link>
        );
      })}
    </nav>
  );
}

/** Abschnitt einer Detailseite: Karte mit Ueberschrift. */
export function Panel({
  title,
  description,
  actions,
  children,
  className,
  flush = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Inhalt ohne Innenabstand (z. B. fuer Tabellen). */
  flush?: boolean;
}) {
  return (
    <section className={cn("rounded-xl border border-border bg-surface shadow-xs", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-base leading-snug font-semibold text-foreground">{title}</h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      <div className={cn(flush ? "pt-4" : "p-5")}>{children}</div>
    </section>
  );
}
