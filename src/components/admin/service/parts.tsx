import type { ReactNode } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import type { Tone } from "@/lib/ui/status";
import type { ReturnStatus, TicketPriority, TicketStatus } from "@/server/contracts";

/** Filterleiste (GET-Formular, funktioniert ohne JavaScript; Filter stehen in der Adresse). */
export function AdminFilterBar({
  action,
  label,
  submitLabel,
  resetLabel,
  hasFilters,
  children,
}: {
  action: string;
  label: string;
  submitLabel: string;
  resetLabel: string;
  hasFilters: boolean;
  children: ReactNode;
}) {
  return (
    <form method="get" action={action} role="search" aria-label={label} className="mb-4 flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 lg:flex-row lg:flex-wrap lg:items-end">
      {children}
      <div className="flex items-center gap-2">
        <Button type="submit" variant="secondary">
          <Search aria-hidden="true" className="size-4" />
          {submitLabel}
        </Button>
        {hasFilters ? (
          <Link href={action} className={buttonVariants({ variant: "ghost" })}>
            {resetLabel}
          </Link>
        ) : null}
      </div>
    </form>
  );
}

/** Trefferzahl und Vor/Zurueck. */
export function AdminPager({
  page,
  total,
  pageSize,
  hrefFor,
  labels,
}: {
  page: number;
  total: number;
  pageSize: number;
  hrefFor: (page: number) => string;
  labels: { results: string; previous: string; next: string; pageOf: string };
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav aria-label={labels.pageOf} className="mt-4 flex flex-col items-center justify-between gap-3 sm:flex-row">
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {labels.results}
      </p>
      {pages > 1 ? (
        <div className="flex items-center gap-2">
          {page > 1 ? (
            <Link href={hrefFor(page - 1)} className={buttonVariants({ variant: "outline", size: "sm" })} rel="prev">
              {labels.previous}
            </Link>
          ) : null}
          <span className="text-sm text-muted-foreground">{labels.pageOf}</span>
          {page < pages ? (
            <Link href={hrefFor(page + 1)} className={buttonVariants({ variant: "outline", size: "sm" })} rel="next">
              {labels.next}
            </Link>
          ) : null}
        </div>
      ) : null}
    </nav>
  );
}

export const ADMIN_TICKET_TONES: Record<TicketStatus, Tone> = {
  open: "info",
  waiting_staff: "warning",
  waiting_customer: "accent",
  resolved: "success",
  closed: "neutral",
};
export const ADMIN_PRIORITY_TONES: Record<TicketPriority, Tone> = { low: "neutral", normal: "info", high: "warning", urgent: "danger" };
export const ADMIN_RETURN_TONES: Record<ReturnStatus, Tone> = {
  requested: "warning",
  approved: "accent",
  rejected: "neutral",
  received: "info",
  refunded: "success",
  closed: "neutral",
};

export function ToneBadge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <Badge tone={tone} dot>
      {children}
    </Badge>
  );
}

export function adminDateTime(locale: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Rome" });
}

export function adminDate(locale: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Europe/Rome" });
}

export function adminMoney(cents: number, locale: string): string {
  return formatMoney(cents, locale);
}
