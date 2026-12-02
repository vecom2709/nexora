import Image from "next/image";
import { cn } from "@/lib/ui/cn";
import { BRAND_NAME, isBrandName } from "./geometry";

/**
 * OMLIVO-Logo (Server und Client, ohne Hooks).
 *
 * Grundlage ist das originale goldene Logo (assets/brand/omlivo-logo-original.jpg). Form und Gestaltung bleiben
 * unveraendert; assets/brand/make-logo-assets.py entfernt nur den schwarzen Hintergrund und schneidet Zeichen,
 * Schriftzug, Slogan und Gesamtlogo aus. Die Bilder liegen fertig skaliert als WebP in public/brand/ und werden
 * ohne Bildoptimierer ausgeliefert. Das Logo ist fuer dunklen Grund gestaltet: Kopfzeile, Hero, Fusszeile und
 * Ladebildschirm sind deshalb in jeder Darstellung schwarz (Utility brand-stage).
 */

const MARK = {
  src: "/brand/omlivo-mark.webp",
  width: 197,
  height: 192,
} as const;
const WORDMARK = {
  src: "/brand/omlivo-wordmark.webp",
  width: 411,
  height: 64,
} as const;
const SLOGAN = {
  src: "/brand/omlivo-slogan.webp",
  width: 556,
  height: 24,
} as const;
const FULL = {
  src: "/brand/omlivo-logo.webp",
  width: 720,
  height: 725,
} as const;

type Asset = typeof MARK | typeof WORDMARK | typeof SLOGAN | typeof FULL;
type ImgProps = { className?: string; title?: string; priority?: boolean };

/** Grafik mit Namen (title) oder rein dekorativ (alt=""). */
function LogoImage({
  asset,
  className,
  title,
  priority,
}: ImgProps & { asset: Asset }) {
  return (
    <Image
      src={asset.src}
      width={asset.width}
      height={asset.height}
      alt={title ?? ""}
      aria-hidden={title ? undefined : true}
      unoptimized
      priority={priority}
      loading={priority ? undefined : "eager"}
      draggable={false}
      className={cn("logo-relief w-auto shrink-0 select-none", className)}
    />
  );
}

/** Das Zeichen (goldenes "O" mit Schwung). Hoehe ueber die Klasse setzen (z. B. h-9). */
export function OmlivoMark(props: ImgProps) {
  return <LogoImage asset={MARK} {...props} />;
}

/** Der goldene Schriftzug "OMLIVO". Hoehe ueber die Klasse setzen (z. B. h-4). */
export function OmlivoWordmark(props: ImgProps) {
  return <LogoImage asset={WORDMARK} {...props} />;
}

/** Der Slogan "INFINITE POSSIBILITIES" mit den Linien aus dem Logo. Hoehe ueber die Klasse setzen. */
export function OmlivoSlogan(props: ImgProps) {
  return <LogoImage asset={SLOGAN} {...props} />;
}

/** Das vollstaendige Logo (Zeichen, Schriftzug, Slogan). Breite ueber die Klasse setzen. */
export function OmlivoFullLogo({ className, ...props }: ImgProps) {
  return (
    <LogoImage asset={FULL} className={cn("h-auto", className)} {...props} />
  );
}

export type BrandLogoProps = {
  /** Shopname aus den Einstellungen. Ist es "OMLIVO", erscheint das Logo, sonst der Name als Text. */
  name: string;
  /** Bereichsangabe unter dem Logo, z. B. "Verwaltung". */
  tagline?: string;
  size?: "sm" | "md" | "lg";
  /** inline: Zeichen und Schriftzug nebeneinander (Kopfzeilen); full: ganzes Logo (Fusszeile, Anmeldung, Hero). */
  variant?: "inline" | "full";
  /** Nur das Zeichen zeigen (schmale Leiste); der Name bleibt fuer Screenreader erhalten. */
  markOnly?: boolean;
  /** Bild sofort laden (Logo oberhalb der Falz, z. B. im Hero). */
  priority?: boolean;
  className?: string;
};

const sizes = {
  sm: {
    mark: "h-7",
    word: "h-3",
    gap: "gap-2",
    text: "text-sm",
    tagline: "text-[0.625rem]",
    full: "w-36",
  },
  md: {
    mark: "h-9",
    word: "h-4",
    gap: "gap-2.5",
    text: "text-lg",
    tagline: "text-[0.6875rem]",
    full: "w-44",
  },
  lg: {
    mark: "h-12",
    word: "h-5",
    gap: "gap-3",
    text: "text-2xl",
    tagline: "text-xs",
    full: "w-64 sm:w-80",
  },
} as const;

/**
 * Markenlogo. Der zugaengliche Name ist immer der Shopname als echter Text (sr-only); die Grafiken sind
 * dekorativ, damit nichts doppelt angesagt wird.
 */
export function BrandLogo({
  name,
  tagline,
  size = "md",
  variant = "inline",
  markOnly = false,
  priority = false,
  className,
}: BrandLogoProps) {
  const s = sizes[size];
  const label = name.trim() || BRAND_NAME;
  const brand = isBrandName(label);
  const areaLine = tagline ? (
    <span
      className={cn(
        "truncate font-medium tracking-eyebrow text-muted-foreground uppercase",
        s.tagline,
      )}
    >
      {tagline}
    </span>
  ) : null;

  if (!brand) {
    return (
      <span
        className={cn(
          "inline-flex min-w-0 flex-col items-start gap-1",
          className,
        )}
      >
        <span
          className={cn(
            "truncate font-display font-medium tracking-display text-foreground",
            s.text,
          )}
        >
          {label}
        </span>
        {areaLine}
      </span>
    );
  }

  if (markOnly) {
    return (
      <span className={cn("inline-flex items-center", className)}>
        <OmlivoMark className={s.mark} priority={priority} />
        <span className="sr-only">{label}</span>
      </span>
    );
  }

  if (variant === "full") {
    return (
      <span
        className={cn(
          "inline-flex min-w-0 flex-col items-start gap-3",
          className,
        )}
      >
        <OmlivoFullLogo className={s.full} priority={priority} />
        <span className="sr-only">{label}</span>
        {areaLine}
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex min-w-0 flex-col items-start gap-1.5",
        className,
      )}
    >
      <span className={cn("inline-flex items-center", s.gap)}>
        <OmlivoMark className={s.mark} priority={priority} />
        <OmlivoWordmark className={s.word} priority={priority} />
      </span>
      <span className="sr-only">{label}</span>
      {areaLine}
    </span>
  );
}
