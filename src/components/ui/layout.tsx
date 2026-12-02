import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/ui/cn";

type ContainerSize = "page" | "prose" | "narrow";
const containerSizes: Record<ContainerSize, string> = {
  page: "max-w-page",
  prose: "max-w-prose-wide",
  narrow: "max-w-md",
};

export type ContainerProps = HTMLAttributes<HTMLElement> & {
  size?: ContainerSize;
  as?: "div" | "section" | "main" | "article" | "header" | "footer" | "nav";
};

/** Zentrierter Inhaltsbereich mit einheitlichem Seitenrand (px-gutter). */
export function Container({ size = "page", as: Tag = "div", className, ...props }: ContainerProps) {
  return <Tag className={cn("mx-auto w-full px-gutter", containerSizes[size], className)} {...props} />;
}

export type SectionHeadingProps = {
  /** Kleine Zeile ueber der Ueberschrift. */
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Aktionen rechts (z. B. "Alle ansehen"). */
  actions?: ReactNode;
  as?: "h1" | "h2" | "h3";
  align?: "left" | "center";
  /** "display": Serifenschrift fuer Shop-Seiten; "plain": sachlich fuer die Verwaltung. */
  variant?: "display" | "plain";
  id?: string;
  className?: string;
};

export function SectionHeading({
  eyebrow,
  title,
  description,
  actions,
  as: Tag = "h2",
  align = "left",
  variant = "display",
  id,
  className,
}: SectionHeadingProps) {
  const isPageTitle = Tag === "h1";
  return (
    <div
      className={cn(
        "flex flex-wrap items-end justify-between gap-x-6 gap-y-4",
        align === "center" && "flex-col items-center text-center",
        className,
      )}
    >
      <div className={cn("flex max-w-prose-wide flex-col gap-2", align === "center" && "items-center")}>
        {eyebrow ? <p className="text-xs font-semibold tracking-eyebrow text-accent uppercase">{eyebrow}</p> : null}
        <Tag
          id={id}
          className={cn(
            "text-foreground",
            variant === "display"
              ? cn("font-display font-medium tracking-display", isPageTitle ? "text-4xl sm:text-5xl" : "text-3xl sm:text-4xl")
              : cn("font-semibold", isPageTitle ? "text-2xl" : "text-lg"),
          )}
        >
          {title}
        </Tag>
        {description ? (
          <p className={cn("text-muted-foreground", variant === "display" ? "text-base sm:text-lg" : "text-sm")}>{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
    </div>
  );
}

export type SeparatorProps = {
  orientation?: "horizontal" | "vertical";
  /** Rein dekorativ (Standard) oder als inhaltliche Trennung fuer Screenreader. */
  decorative?: boolean;
  className?: string;
};

export function Separator({ orientation = "horizontal", decorative = true, className }: SeparatorProps) {
  return (
    <div
      role={decorative ? "none" : "separator"}
      aria-orientation={decorative ? undefined : orientation}
      className={cn("shrink-0 bg-border", orientation === "horizontal" ? "h-px w-full" : "h-full w-px self-stretch", className)}
    />
  );
}

export type SkeletonProps = HTMLAttributes<HTMLDivElement>;

/** Platzhalter waehrend des Ladens; Groesse ueber className (z. B. "h-6 w-40"). */
export function Skeleton({ className, ...props }: SkeletonProps) {
  return <div aria-hidden="true" className={cn("skeleton-shimmer animate-shimmer rounded-md", className)} {...props} />;
}

export type EmptyStateProps = {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Schaltflaeche(n) fuer den naechsten Schritt. */
  action?: ReactNode;
  className?: string;
};

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-border px-6 py-14 text-center", className)}>
      {icon ? (
        <div aria-hidden="true" className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-6">
          {icon}
        </div>
      ) : null}
      <div className="flex max-w-md flex-col gap-1.5">
        <p className="text-base font-semibold text-foreground">{title}</p>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {action ? <div className="flex flex-wrap items-center justify-center gap-3">{action}</div> : null}
    </div>
  );
}
