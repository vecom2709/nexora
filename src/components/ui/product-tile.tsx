import type { HTMLAttributes, ReactNode } from "react";
import { ImageOff } from "lucide-react";
import { cn } from "@/lib/ui/cn";
import { Skeleton } from "./layout";

/**
 * Basis fuer Produktkarten (Shop, Wunschliste, Vergleich, Empfehlungen) im NEXORA-Stil: ruhige Bildflaeche,
 * grosszuegige Abstaende, dezentes Anheben beim Ueberfahren (abgeschaltet bei prefers-reduced-motion).
 * Bausteine statt Konfiguration - Bild (next/image), Link-Komponente und Texte liefert der Aufrufer.
 *
 *   <ProductTile>
 *     <ProductTileMedia>{bild ? <Image fill … className={productTileImageClasses} /> : null}</ProductTileMedia>
 *     <ProductTileBadges><Badge>…</Badge></ProductTileBadges>
 *     <ProductTileBody>
 *       <ProductTileEyebrow>{marke}</ProductTileEyebrow>
 *       <ProductTileTitle><Link href={…} className={productTileLinkClasses}>{name}</Link></ProductTileTitle>
 *       <Price … />
 *     </ProductTileBody>
 *   </ProductTile>
 *
 * Der Link im Titel macht ueber ::after die ganze Karte klickbar; weitere Bedienelemente (z. B. Merken-Knopf)
 * in <ProductTileActions> liegen darueber und bleiben einzeln bedienbar.
 */

export type ProductTileProps = HTMLAttributes<HTMLElement> & {
  /** Gedaempfte Darstellung (z. B. nicht lieferbar). */
  muted?: boolean;
  /** Mit Rahmen und Flaeche (Karte) statt freistehend im Raster. */
  framed?: boolean;
};

export function ProductTile({ muted = false, framed = false, className, ...props }: ProductTileProps) {
  return (
    <article
      data-muted={muted ? "" : undefined}
      className={cn(
        "group/tile relative flex flex-col gap-4",
        framed &&
          "rounded-2xl border border-border bg-surface p-3 shadow-xs transition-[box-shadow,border-color,transform] duration-300 ease-out-soft hover:-translate-y-0.5 hover:border-border-strong hover:shadow-md motion-reduce:hover:translate-y-0",
        className,
      )}
      {...props}
    />
  );
}

export type ProductTileMediaProps = HTMLAttributes<HTMLDivElement> & {
  /** Seitenverhaeltnis der Bildflaeche. */
  ratio?: "portrait" | "square" | "landscape";
  /** Zugaenglicher Text, wenn kein Bild vorhanden ist (z. B. "Kein Bild vorhanden"). */
  emptyLabel?: string;
};

const ratios = { portrait: "aspect-[4/5]", square: "aspect-square", landscape: "aspect-[4/3]" } as const;

/** Bildflaeche; ohne Kinder erscheint ein ruhiger Platzhalter mit Symbol (kein erfundenes Bild). */
export function ProductTileMedia({ ratio = "portrait", emptyLabel, className, children, ...props }: ProductTileMediaProps) {
  const empty = children === null || children === undefined || children === false;
  return (
    <div className={cn("relative overflow-hidden rounded-xl bg-muted", ratios[ratio], "group-data-[muted]/tile:opacity-60", className)} {...props}>
      {empty ? (
        <div className="flex size-full items-center justify-center text-subtle">
          <ImageOff aria-hidden="true" className="size-8" strokeWidth={1.5} />
          {emptyLabel ? <span className="sr-only">{emptyLabel}</span> : null}
        </div>
      ) : (
        children
      )}
    </div>
  );
}

/** Klassen fuer das Produktbild (next/image mit fill): fuellt die Flaeche, zoomt beim Ueberfahren minimal. */
export const productTileImageClasses =
  "object-cover transition-transform duration-700 ease-out-soft group-hover/tile:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover/tile:scale-100";

/** Plaketten oben links auf dem Bild (Angebot, nicht lieferbar …). Nur echte Zustaende, keine Werbesiegel. */
export function ProductTileBadges({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("pointer-events-none absolute top-3 left-3 z-[1] flex flex-col items-start gap-1.5", className)} {...props} />;
}

/** Bedienelemente oben rechts auf dem Bild (z. B. Merken, Vergleichen); liegen ueber dem Karten-Link. */
export function ProductTileActions({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("absolute top-3 right-3 z-[2] flex flex-col gap-2 [&>*]:shadow-sm", className)} {...props} />;
}

export function ProductTileBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1.5 px-0.5", className)} {...props} />;
}

/** Kleine Vorzeile in Versalien (Marke, Kategorie). */
export function ProductTileEyebrow({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-[0.6875rem] font-semibold tracking-eyebrow text-muted-foreground uppercase", className)} {...props} />;
}

export type ProductTileTitleProps = HTMLAttributes<HTMLHeadingElement> & { as?: "h2" | "h3" | "h4" };

export function ProductTileTitle({ as: Tag = "h3", className, ...props }: ProductTileTitleProps) {
  return <Tag className={cn("line-clamp-2 text-base leading-snug font-medium text-foreground", className)} {...props} />;
}

/** Klassen fuer den Link im Titel: macht die ganze Karte klickbar und unterstreicht beim Ueberfahren. */
export const productTileLinkClasses =
  "rounded-xs underline-offset-4 decoration-1 group-hover/tile:underline after:absolute after:inset-0 after:z-[1] after:rounded-2xl";

/** Zusatzzeile (Lieferzeit, Variantenzahl …) in gedaempfter Schrift. */
export function ProductTileMeta({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm text-muted-foreground", className)} {...props} />;
}

/** Ladezustand einer Karte (gleiche Masse wie die fertige Karte, kein Layoutsprung). */
export function ProductTileSkeleton({ ratio = "portrait", className }: { ratio?: ProductTileMediaProps["ratio"]; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex flex-col gap-4", className)}>
      <Skeleton className={cn("w-full rounded-xl", ratios[ratio])} />
      <div className="flex flex-col gap-2 px-0.5">
        <Skeleton className="h-3 w-1/4" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/3" />
      </div>
    </div>
  );
}

/** Raster fuer Produktkarten: 2 / 3 / 4 Spalten mit grosszuegigen Abstaenden. */
export function ProductTileGrid({ className, label, children }: { className?: string; label?: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className={cn("grid grid-cols-2 gap-x-4 gap-y-10 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-12 lg:grid-cols-4 lg:gap-x-8", className)}>
      {children}
    </ul>
  );
}
