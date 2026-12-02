import { Star } from "lucide-react";
import { cn } from "@/lib/ui/cn";

export type RatingStarsProps = {
  /** Wert 0-5 (Durchschnitt oder einzelne Bewertung). */
  value: number;
  /** Text fuer Screenreader, z. B. "4,5 von 5 Sternen". Die Sterne selbst sind dekorativ. */
  label: string;
  size?: "sm" | "md";
  className?: string;
};

/** Fuenf Sterne, anteilig gefuellt (halbe Sterne gerundet). */
export function RatingStars({ value, label, size = "md", className }: RatingStarsProps) {
  const rounded = Math.round(Math.min(Math.max(value, 0), 5) * 2) / 2;
  const iconSize = size === "sm" ? "size-3.5" : "size-4.5";
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: 5 }, (_, index) => {
        const fill = Math.min(Math.max(rounded - index, 0), 1);
        return (
          <span key={index} aria-hidden="true" className={cn("relative inline-block", iconSize)}>
            <Star className={cn("absolute inset-0 text-border-strong", iconSize)} />
            {fill > 0 ? (
              <span className="absolute inset-0 overflow-hidden" style={{ width: `${fill * 100}%` }}>
                <Star className={cn("fill-current text-warning", iconSize)} />
              </span>
            ) : null}
          </span>
        );
      })}
    </span>
  );
}

/** Durchschnitt mit einer Nachkommastelle in der Sprache des Besuchers. */
export function formatAverage(average: number, locale: string): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.round(average * 10) / 10);
}
