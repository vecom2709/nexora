import type { SVGProps } from "react";
import { cn } from "@/lib/ui/cn";
import { MARK_DOT, MARK_RADIUS, MARK_SIZE, MARK_STROKE, WORDMARK_STROKE, isNexoraName, markPathData, wordmarkGeometry } from "./geometry";

/**
 * NEXORA-Logo als SVG-Komponenten (Server und Client, ohne Hooks).
 * Farben kommen aus den Tokens in globals.css (--logo-mark, --logo-mark-fg, --logo-accent) und wechseln mit
 * dem Hell-/Dunkelmodus. Die Wortmarke uebernimmt die Textfarbe (currentColor).
 */

type SvgProps = Omit<SVGProps<SVGSVGElement>, "children" | "viewBox">;

/** Zugaenglichkeit: mit `title` ein Bild mit Namen, ohne `title` rein dekorativ. */
function a11y(title: string | undefined) {
  return title ? ({ role: "img", "aria-label": title } as const) : ({ "aria-hidden": true, focusable: "false" } as const);
}

/** Das Zeichen (abgerundetes Quadrat mit "N"-Linienzug und Knotenpunkt). */
export function NexoraMark({ title, className, ...props }: SvgProps & { title?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${MARK_SIZE} ${MARK_SIZE}`} className={cn("shrink-0", className)} {...a11y(title)} {...props}>
      {title ? <title>{title}</title> : null}
      <rect width={MARK_SIZE} height={MARK_SIZE} rx={MARK_RADIUS} fill="var(--logo-mark)" />
      <path d={markPathData()} fill="none" stroke="var(--logo-mark-fg)" strokeWidth={MARK_STROKE} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={MARK_DOT.cx} cy={MARK_DOT.cy} r={MARK_DOT.r} fill="var(--logo-accent)" />
    </svg>
  );
}

const WORDMARK = wordmarkGeometry();

/** Die gezeichnete Wortmarke "NEXORA" in der aktuellen Textfarbe. Hoehe ueber die Klasse setzen (z. B. h-4 w-auto). */
export function NexoraWordmark({ title, className, ...props }: SvgProps & { title?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={WORDMARK.viewBox} className={cn("w-auto shrink-0", className)} {...a11y(title)} {...props}>
      {title ? <title>{title}</title> : null}
      <path d={WORDMARK.d} fill="none" stroke="currentColor" strokeWidth={WORDMARK_STROKE} strokeLinecap="butt" strokeLinejoin="round" />
    </svg>
  );
}

export type BrandLogoProps = {
  /** Shopname aus den Einstellungen. Ist es "NEXORA", erscheint die Wortmarke, sonst der Name als Text. */
  name: string;
  /** Unterzeile, z. B. "Smart Shopping" oder "Verwaltung". */
  tagline?: string;
  size?: "sm" | "md" | "lg";
  /** Nur das Zeichen zeigen (z. B. schmale Seitenleiste); der Name bleibt fuer Screenreader erhalten. */
  markOnly?: boolean;
  className?: string;
};

const sizes = {
  sm: { mark: "size-7", word: "h-3", text: "text-base", tagline: "text-[0.625rem]" },
  md: { mark: "size-8", word: "h-3.5", text: "text-lg", tagline: "text-[0.6875rem]" },
  lg: { mark: "size-11", word: "h-5", text: "text-2xl", tagline: "text-xs" },
} as const;

/**
 * Vollstaendiges Logo: Zeichen plus Wortmarke (bzw. Shopname). Der zugaengliche Name ist immer der Shopname
 * als echter Text (sr-only), damit Links mit dem Logo einen Namen haben und Suchmaschinen ihn lesen.
 */
export function BrandLogo({ name, tagline, size = "md", markOnly = false, className }: BrandLogoProps) {
  const s = sizes[size];
  const label = name.trim() || "NEXORA";
  const wordmark = isNexoraName(label);
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2.5 text-foreground", className)}>
      <NexoraMark className={s.mark} />
      {markOnly ? (
        <span className="sr-only">{label}</span>
      ) : (
        <span className="flex min-w-0 flex-col justify-center gap-1 leading-none">
          {wordmark ? (
            <>
              <NexoraWordmark className={s.word} />
              <span className="sr-only">{label}</span>
            </>
          ) : (
            <span className={cn("truncate font-display font-medium tracking-display", s.text)}>{label}</span>
          )}
          {tagline ? <span className={cn("truncate font-medium tracking-eyebrow text-muted-foreground uppercase", s.tagline)}>{tagline}</span> : null}
        </span>
      )}
    </span>
  );
}
