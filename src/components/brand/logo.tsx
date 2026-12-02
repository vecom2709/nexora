import Image from "next/image";
import { cn } from "@/lib/ui/cn";
import { isNexoraName } from "./geometry";

/**
 * NEXORA-Logo (Server und Client, ohne Hooks).
 *
 * Grundlage ist das goldene Firmenlogo (assets/brand/nexora-logo-original.jpg), freigestellt mit
 * assets/brand/make-logo-assets.py. Die Bilder liegen fertig skaliert als WebP in public/brand/ und werden
 * deshalb ohne Bildoptimierer ausgeliefert. Das Logo ist fuer dunklen Grund gestaltet und liegt darum immer
 * auf einer dunklen, plastischen Plakette (Utilities logo-plaque und logo-relief in globals.css).
 */

const MARK = {
  src: "/brand/nexora-mark.webp",
  width: 213,
  height: 128,
} as const;
const WORDMARK = {
  src: "/brand/nexora-wordmark.webp",
  width: 505,
  height: 48,
} as const;
const FULL = {
  src: "/brand/nexora-logo.webp",
  width: 720,
  height: 433,
} as const;

type ImgProps = { className?: string; title?: string };

/** Grafik mit Namen (title) oder rein dekorativ (alt=""). */
function LogoImage({
  asset,
  className,
  title,
}: ImgProps & { asset: typeof MARK | typeof WORDMARK | typeof FULL }) {
  return (
    <Image
      src={asset.src}
      width={asset.width}
      height={asset.height}
      alt={title ?? ""}
      aria-hidden={title ? undefined : true}
      unoptimized
      loading="eager"
      draggable={false}
      className={cn("logo-relief w-auto shrink-0 select-none", className)}
    />
  );
}

/** Das Zeichen (goldenes "V" mit Umlaufbahn). Hoehe ueber die Klasse setzen (z. B. h-7). */
export function NexoraMark({ className, title }: ImgProps) {
  return <LogoImage asset={MARK} className={className} title={title} />;
}

/** Der goldene Schriftzug "NEXORA". Hoehe ueber die Klasse setzen (z. B. h-3.5). */
export function NexoraWordmark({ className, title }: ImgProps) {
  return <LogoImage asset={WORDMARK} className={className} title={title} />;
}

/** Das vollstaendige Logo mit Zeichen, Schriftzug und "BEYOND TOMORROW". Breite ueber die Klasse setzen. */
export function NexoraFullLogo({ className, title }: ImgProps) {
  return (
    <LogoImage asset={FULL} className={cn("h-auto", className)} title={title} />
  );
}

export type BrandLogoProps = {
  /** Shopname aus den Einstellungen. Ist es "NEXORA", erscheint der goldene Schriftzug, sonst der Name als Text. */
  name: string;
  /** Unterzeile neben der Plakette, z. B. "Verwaltung". */
  tagline?: string;
  size?: "sm" | "md" | "lg";
  /** inline: Zeichen und Schriftzug nebeneinander (Kopfzeilen); full: ganzes Logo untereinander (Fusszeile, Anmeldung). */
  variant?: "inline" | "full";
  /** Nur das Zeichen zeigen (z. B. schmale Leiste); der Name bleibt fuer Screenreader erhalten. */
  markOnly?: boolean;
  className?: string;
};

const sizes = {
  sm: {
    /* Seitenleisten sind schmal: Unterzeile unter der Plakette, damit auch "Amministrazione" passt. */
    layout: "flex-col items-start gap-1",
    plaque: "gap-2 rounded-lg px-2.5 py-1",
    mark: "h-6",
    word: "h-[0.6875rem]",
    text: "text-sm",
    tagline: "text-[0.625rem]",
    full: "w-40",
  },
  md: {
    layout: "items-center gap-2.5",
    plaque: "gap-2 rounded-xl px-3 py-1.5",
    mark: "h-7",
    word: "h-3",
    text: "text-base",
    tagline: "text-[0.6875rem]",
    full: "w-52",
  },
  lg: {
    layout: "items-center gap-2.5",
    plaque: "gap-3 rounded-xl px-3.5 py-2",
    mark: "h-9",
    word: "h-4",
    text: "text-lg",
    tagline: "text-xs",
    full: "w-64",
  },
} as const;

/**
 * Logo auf der Plakette. Der zugaengliche Name ist immer der Shopname als echter Text (sr-only), damit Links
 * mit dem Logo einen Namen haben und Suchmaschinen ihn lesen; die Grafiken selbst sind dekorativ.
 */
export function BrandLogo({
  name,
  tagline,
  size = "md",
  variant = "inline",
  markOnly = false,
  className,
}: BrandLogoProps) {
  const s = sizes[size];
  const label = name.trim() || "NEXORA";
  const brand = isNexoraName(label);

  if (variant === "full" && brand && !markOnly) {
    return (
      <span
        className={cn(
          "inline-flex min-w-0 flex-col items-start gap-2",
          className,
        )}
      >
        <span className="logo-plaque inline-flex rounded-2xl px-6 py-4">
          <NexoraFullLogo className={s.full} />
        </span>
        <span className="sr-only">{label}</span>
        {tagline ? (
          <span
            className={cn(
              "truncate font-medium tracking-eyebrow text-muted-foreground uppercase",
              s.tagline,
            )}
          >
            {tagline}
          </span>
        ) : null}
      </span>
    );
  }

  return (
    <span
      className={cn("inline-flex min-w-0 text-foreground", s.layout, className)}
    >
      <span
        className={cn(
          "logo-plaque inline-flex items-center",
          brand ? "shrink-0" : "min-w-0",
          s.plaque,
        )}
      >
        <NexoraMark className={s.mark} />
        {markOnly ? null : brand ? (
          <NexoraWordmark className={s.word} />
        ) : (
          <span
            className={cn(
              "truncate font-display font-medium tracking-display text-[#ecc76e]",
              s.text,
            )}
          >
            {label}
          </span>
        )}
      </span>
      {brand || markOnly ? <span className="sr-only">{label}</span> : null}
      {tagline && !markOnly ? (
        <span
          className={cn(
            "truncate font-medium tracking-eyebrow text-muted-foreground uppercase",
            s.tagline,
          )}
        >
          {tagline}
        </span>
      ) : null}
    </span>
  );
}
