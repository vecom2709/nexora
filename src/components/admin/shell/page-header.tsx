import type { ReactNode } from "react";
import { Breadcrumbs, type BreadcrumbItem } from "@/components/ui/navigation";
import { cn } from "@/lib/ui/cn";

export type AdminPageHeaderProps = {
  title: ReactNode;
  description?: ReactNode;
  /** Pfad zur Seite, z. B. [{ label: "Bestellungen", href: "/admin/orders" }, { label: "O-2026-000012" }]. */
  breadcrumbs?: BreadcrumbItem[];
  /** Schaltflaechen rechts (z. B. "Neues Produkt"). */
  actions?: ReactNode;
  className?: string;
};

/** Einheitlicher Seitenkopf der Verwaltung: Brotkrumen, h1, Beschreibung, Aktionen. */
export function AdminPageHeader({ title, description, breadcrumbs, actions, className }: AdminPageHeaderProps) {
  return (
    <div className={cn("mb-6 flex flex-col gap-3", className)}>
      {breadcrumbs && breadcrumbs.length > 0 ? <Breadcrumbs items={breadcrumbs} /> : null}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl leading-tight font-semibold tracking-tight text-foreground">{title}</h1>
          {description ? <p className="max-w-prose-wide text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}
