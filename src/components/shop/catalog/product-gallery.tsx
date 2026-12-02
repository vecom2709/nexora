"use client";

import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, ImageOff, ZoomIn } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/ui/cn";

export type GalleryImage = { url: string; alt: string | null };

export type ProductGalleryProps = {
  images: readonly GalleryImage[];
  productName: string;
  className?: string;
};

const MAIN_SIZES = "(min-width: 1024px) 40rem, 100vw";

/**
 * Bildergalerie der Produktseite: grosses Bild, Vorschaubilder als Schaltflaechen, Pfeiltasten zum Blaettern,
 * Vergroesserung in einem modalen Dialog (Escape schliesst, Fokus kehrt zum Ausloeser zurueck).
 */
export function ProductGallery({ images, productName, className }: ProductGalleryProps) {
  const t = useTranslations("product");
  const common = useTranslations("common");
  const [index, setIndex] = useState(0);
  const [zoomOpen, setZoomOpen] = useState(false);

  const total = images.length;
  const current = Math.min(index, Math.max(0, total - 1));
  const image = images[current];

  const step = useCallback(
    (delta: number) => {
      if (total <= 1) return;
      setIndex((value) => (Math.min(value, total - 1) + delta + total) % total);
    },
    [total],
  );

  const onArrowKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      step(1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      step(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      setIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setIndex(Math.max(0, total - 1));
    }
  };

  // Im Dialog liegt der Fokus anfangs auf "Schliessen" (ausserhalb des Bildbereichs): Pfeiltasten daher global abfangen.
  useEffect(() => {
    if (!zoomOpen) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "ArrowRight") step(1);
      else if (event.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomOpen, step]);

  if (!image) {
    return (
      <div className={cn("flex aspect-square items-center justify-center rounded-2xl border border-border bg-muted text-subtle", className)}>
        <ImageOff aria-hidden="true" className="size-10" />
        <span className="sr-only">{t("card.noImage")}</span>
      </div>
    );
  }

  const alt = image.alt ?? productName;
  const position = t("gallery.position", { index: current + 1, total });

  return (
    <section aria-label={t("gallery.label")} className={cn("flex flex-col gap-3", className)}>
      <div className="relative">
        <button
          type="button"
          onClick={() => setZoomOpen(true)}
          onKeyDown={onArrowKeys}
          aria-haspopup="dialog"
          aria-label={total > 1 ? `${t("gallery.zoom")} – ${position}` : t("gallery.zoom")}
          className="group relative block aspect-square w-full cursor-zoom-in overflow-hidden rounded-2xl border border-border bg-muted"
        >
          <Image key={image.url} src={image.url} alt={alt} fill priority sizes={MAIN_SIZES} className="animate-fade-in object-cover" />
          <span
            aria-hidden="true"
            className="absolute right-3 bottom-3 inline-flex size-10 items-center justify-center rounded-full border border-border bg-surface/90 text-foreground shadow-sm transition-opacity duration-150 group-hover:opacity-100 sm:opacity-0 sm:group-focus-visible:opacity-100"
          >
            <ZoomIn className="size-5" />
          </span>
        </button>
        {total > 1 ? (
          <p aria-live="polite" className="sr-only">
            {position}
          </p>
        ) : null}
      </div>

      {total > 1 ? (
        <ul className="flex gap-2 overflow-x-auto p-1 sm:grid sm:grid-cols-6 sm:overflow-visible">
          {images.map((entry, i) => {
            const active = i === current;
            return (
              <li key={`${entry.url}-${i}`} className="w-16 shrink-0 sm:w-auto">
                <button
                  type="button"
                  onClick={() => setIndex(i)}
                  onKeyDown={onArrowKeys}
                  aria-label={t("gallery.thumbnail", { index: i + 1, total })}
                  aria-current={active ? "true" : undefined}
                  className={cn(
                    "relative block aspect-square w-full overflow-hidden rounded-lg border bg-muted transition-[border-color,opacity] duration-150",
                    active ? "border-foreground" : "border-border opacity-75 hover:border-border-strong hover:opacity-100",
                  )}
                >
                  <Image src={entry.url} alt="" fill sizes="6rem" className="object-cover" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      <Dialog
        open={zoomOpen}
        onClose={() => setZoomOpen(false)}
        title={t("gallery.dialogTitle", { name: productName })}
        description={total > 1 ? position : undefined}
        size="xl"
        closeLabel={common("actions.close")}
      >
        <div className="flex flex-col gap-4">
          <div className="relative h-[min(68dvh,48rem)] w-full overflow-hidden rounded-lg bg-muted">
            <Image key={image.url} src={image.url} alt={alt} fill sizes="(min-width: 1024px) 56rem, 100vw" className="object-contain" />
          </div>
          {total > 1 ? (
            <div className="flex items-center justify-between gap-3">
              <Button variant="outline" size="icon" onClick={() => step(-1)} aria-label={t("gallery.previous")}>
                <ChevronLeft aria-hidden="true" className="size-5" />
              </Button>
              <p aria-hidden="true" className="text-sm text-muted-foreground tabular-nums">
                {position}
              </p>
              <Button variant="outline" size="icon" onClick={() => step(1)} aria-label={t("gallery.next")}>
                <ChevronRight aria-hidden="true" className="size-5" />
              </Button>
            </div>
          ) : null}
        </div>
      </Dialog>
    </section>
  );
}
