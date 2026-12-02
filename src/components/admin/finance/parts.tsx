import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, Download } from "lucide-react";
import { buttonVariants, type ButtonVariant } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/layout";
import { cn } from "@/lib/ui/cn";
import type { Tone } from "@/lib/ui/status";
import { money } from "./format";

/** Filterleiste als GET-Formular: funktioniert ohne JavaScript, der Zustand steht in der Adresse. */
export function FilterBar({
  action,
  children,
  label = "Filter",
  submitLabel = "Anwenden",
  resetLabel = "Zurücksetzen",
  resetHref,
  className,
}: {
  /** Zieladresse (die Seite selbst). */
  action: string;
  children: ReactNode;
  label?: string;
  submitLabel?: string;
  resetLabel?: string;
  /** Adresse ohne Filter; ohne Angabe wird kein Zuruecksetzen-Link gezeigt. */
  resetHref?: string;
  className?: string;
}) {
  return (
    <form
      method="get"
      action={action}
      role="search"
      aria-label={label}
      className={cn("mb-6 flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 shadow-xs sm:p-5", className)}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">{children}</div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={buttonVariants({ variant: "secondary", size: "sm" })}>
          {submitLabel}
        </button>
        {resetHref ? (
          <Link href={resetHref} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            {resetLabel}
          </Link>
        ) : null}
      </div>
    </form>
  );
}

export type SubNavItem = { href: string; label: string; key: string };

/** Unternavigation eines Bereichs (z. B. Reiter der Einstellungen) aus echten Links. */
export function SubNav({ items, active, label }: { items: SubNavItem[]; active: string; label: string }) {
  return (
    <nav aria-label={label} className="mb-6 overflow-x-auto border-b border-border">
      <ul className="flex min-w-max gap-1">
        {items.map((item) => {
          const current = item.key === active;
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex h-11 items-center border-b-2 px-4 text-sm font-medium whitespace-nowrap transition-colors duration-150",
                  current ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Download-Link auf einen Route Handler. Bewusst <a> statt next/link: kein Vorabruf, der Browser laedt die Datei. */
export function DownloadLink({
  href,
  children,
  variant = "outline",
  size = "sm",
  className,
}: {
  href: string;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <a href={href} download className={buttonVariants({ variant, size, className })}>
      <Download aria-hidden="true" className="size-4" />
      {children}
    </a>
  );
}

/** Geldbetrag fuer Tabellen: Ziffern gleich breit, negative Werte farblich und mit Minuszeichen. */
export function Amount({ cents, emphasize = false, className }: { cents: number; emphasize?: boolean; className?: string }) {
  return (
    <span className={cn("whitespace-nowrap tabular-nums", cents < 0 && "text-danger", emphasize && "font-semibold", className)}>{money(cents)}</span>
  );
}

const meterTone: Record<Tone, string> = {
  neutral: "bg-subtle",
  info: "bg-info",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  accent: "bg-accent",
};

/** Auslastungsbalken (z. B. Umsatzgrenze). `valueBp`: 10000 = 100 %; Werte darueber fuellen den Balken ganz. */
export function Meter({
  label,
  valueBp,
  tone,
  valueText,
  markers = [],
}: {
  label: string;
  valueBp: number;
  tone: Tone;
  /** Vorgelesener und angezeigter Wert, z. B. "62,4 % von 85.000,00 €". */
  valueText: string;
  /** Markierungen auf dem Balken in Basispunkten (z. B. Warnschwelle bei 8000). */
  markers?: { atBp: number; label: string }[];
}) {
  const width = Math.min(100, Math.max(0, valueBp / 100));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
        <span className="font-medium text-foreground">{label}</span>
        <span className="text-muted-foreground tabular-nums">{valueText}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(width)}
        aria-valuetext={valueText}
        className="relative h-3 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className={cn("h-full rounded-full transition-[width] duration-300", meterTone[tone])} style={{ width: `${width}%` }} />
        {markers.map((marker) => (
          <span
            key={marker.atBp}
            aria-hidden="true"
            title={marker.label}
            className="absolute top-0 h-full w-0.5 bg-foreground/50"
            style={{ left: `${Math.min(100, marker.atBp / 100)}%` }}
          />
        ))}
      </div>
      {markers.length > 0 ? (
        <p className="text-xs text-subtle">{markers.map((marker) => `${marker.label}: ${Math.round(marker.atBp / 100)} %`).join(" · ")}</p>
      ) : null}
    </div>
  );
}

/** Aufklappbarer Hilfetext (natives <details>, per Tastatur bedienbar). */
export function HelpDetails({ summary, children, open = false, className }: { summary: ReactNode; children: ReactNode; open?: boolean; className?: string }) {
  return (
    <details open={open} className={cn("group rounded-xl border border-border bg-surface shadow-xs", className)}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-xl px-5 py-4 text-sm font-semibold text-foreground [&::-webkit-details-marker]:hidden">
        <span>{summary}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-3 border-t border-border px-5 py-4 text-sm leading-relaxed text-muted-foreground [&_strong]:font-semibold [&_strong]:text-foreground">
        {children}
      </div>
    </details>
  );
}

/** Abschnitt mit Ueberschrift innerhalb einer Seite. */
export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("flex flex-col gap-4", className)}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-lg font-semibold text-foreground">{title}</h2>
          {description ? <p className="max-w-prose-wide text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Ladezustand einer Verwaltungsseite: Kopf, Filter und Tabelle als Platzhalter. */
export function PageSkeleton({ rows = 8, stats = 0, label = "Inhalt wird geladen" }: { rows?: number; stats?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      {stats > 0 ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: stats }, (_, index) => (
            <Skeleton key={index} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : null}
      <Skeleton className="h-24 rounded-xl" />
      <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
        {Array.from({ length: rows }, (_, index) => (
          <Skeleton key={index} className="h-9" />
        ))}
      </div>
      <span className="sr-only">{label} …</span>
    </div>
  );
}

/** Hinweis fuer Mitarbeiter ohne Administratorrechte. */
export function AdminOnlyNotice({ what }: { what: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-8 text-center shadow-xs">
      <p className="text-base font-semibold text-foreground">Nur für Administratoren</p>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
        {what} dürfen nur Administratoren einsehen und ändern. Bitte wenden Sie sich an eine Person mit Administratorrechten.
      </p>
    </div>
  );
}
