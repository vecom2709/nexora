import type { ElementType, ReactNode } from "react";
import NextLink from "next/link";
import { ChevronLeft, ChevronRight, Ellipsis } from "lucide-react";
import { cn } from "@/lib/ui/cn";
import { paginationRange } from "@/lib/ui/pagination";

export type BreadcrumbItem = { label: ReactNode; href?: string };

export type BreadcrumbsProps = {
  /** Letzter Eintrag = aktuelle Seite (ohne href). */
  items: BreadcrumbItem[];
  /** aria-label der Navigation; Shop: t("a11y.breadcrumb") aus "common". */
  label?: string;
  /**
   * Link-Komponente. Shop: Link aus "@/i18n/navigation" (ergaenzt die Sprache), Verwaltung: Standard (next/link).
   */
  linkComponent?: ElementType;
  className?: string;
};

export function Breadcrumbs({ items, label = "Sie sind hier", linkComponent: LinkComponent = NextLink, className }: BreadcrumbsProps) {
  if (items.length === 0) return null;
  return (
    <nav aria-label={label} className={className}>
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          return (
            <li key={index} className="flex items-center gap-1.5">
              {index > 0 ? <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-subtle" /> : null}
              {item.href && !isLast ? (
                <LinkComponent href={item.href} className="rounded-xs underline-offset-4 hover:text-foreground hover:underline">
                  {item.label}
                </LinkComponent>
              ) : (
                <span aria-current={isLast ? "page" : undefined} className={cn(isLast && "font-medium text-foreground")}>
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export type PaginationLabels = {
  /** aria-label der Navigation. */
  label: string;
  previous: string;
  next: string;
  /** Erhaelt die Seitenzahl, z. B. (n) => t("pagination.page", { page: n }). */
  page: (page: number) => string;
  current: (page: number) => string;
};

const defaultPaginationLabels: PaginationLabels = {
  label: "Seitennavigation",
  previous: "Vorherige Seite",
  next: "Nächste Seite",
  page: (page) => `Seite ${page}`,
  current: (page) => `Seite ${page}, aktuelle Seite`,
};

export type PaginationProps = {
  /** Aktuelle Seite (1-basiert). */
  page: number;
  pageCount: number;
  /** Baut die Adresse einer Seite, z. B. (p) => `/admin/orders?page=${p}`. */
  hrefFor: (page: number) => string;
  labels?: PaginationLabels;
  linkComponent?: ElementType;
  siblings?: number;
  className?: string;
};

const pageItem =
  "inline-flex h-10 min-w-10 items-center justify-center rounded-md px-3 text-sm font-medium tabular-nums transition-colors duration-150";

/**
 * Blaetterleiste aus echten Links (funktioniert ohne JavaScript, gut fuer Suchmaschinen).
 * Rendert nichts, wenn es nur eine Seite gibt. Wegen der Funktions-Props in Server Components oder
 * in Client Components verwenden - nicht ueber die Server/Client-Grenze reichen.
 */
export function Pagination({
  page,
  pageCount,
  hrefFor,
  labels = defaultPaginationLabels,
  linkComponent: LinkComponent = NextLink,
  siblings = 1,
  className,
}: PaginationProps) {
  const total = Math.max(1, Math.floor(pageCount));
  if (total <= 1) return null;
  const current = Math.min(Math.max(1, Math.floor(page)), total);
  const entries = paginationRange(current, total, siblings);

  return (
    <nav aria-label={labels.label} className={cn("flex items-center justify-center", className)}>
      <ul className="flex flex-wrap items-center gap-1">
        <li>
          {current > 1 ? (
            <LinkComponent href={hrefFor(current - 1)} rel="prev" aria-label={labels.previous} className={cn(pageItem, "text-foreground hover:bg-muted")}>
              <ChevronLeft aria-hidden="true" className="size-4" />
            </LinkComponent>
          ) : (
            <span aria-hidden="true" className={cn(pageItem, "text-subtle opacity-50")}>
              <ChevronLeft className="size-4" />
            </span>
          )}
        </li>
        {entries.map((entry, index) =>
          entry === "ellipsis" ? (
            <li key={`ellipsis-${index}`} aria-hidden="true" className={cn(pageItem, "min-w-8 px-1 text-subtle")}>
              <Ellipsis className="size-4" />
            </li>
          ) : (
            <li key={entry}>
              {entry === current ? (
                <span aria-current="page" aria-label={labels.current(entry)} className={cn(pageItem, "bg-foreground text-background")}>
                  {entry}
                </span>
              ) : (
                <LinkComponent href={hrefFor(entry)} aria-label={labels.page(entry)} className={cn(pageItem, "text-foreground hover:bg-muted")}>
                  {entry}
                </LinkComponent>
              )}
            </li>
          ),
        )}
        <li>
          {current < total ? (
            <LinkComponent href={hrefFor(current + 1)} rel="next" aria-label={labels.next} className={cn(pageItem, "text-foreground hover:bg-muted")}>
              <ChevronRight aria-hidden="true" className="size-4" />
            </LinkComponent>
          ) : (
            <span aria-hidden="true" className={cn(pageItem, "text-subtle opacity-50")}>
              <ChevronRight className="size-4" />
            </span>
          )}
        </li>
      </ul>
    </nav>
  );
}
