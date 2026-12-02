import { cn } from "@/lib/ui/cn";
import { formatMoney } from "@/lib/money";

export type PriceProps = {
  /** Betrag in Integer-Cent. */
  cents: number;
  /** Streichpreis in Cent; wird nur gezeigt, wenn er ueber dem aktuellen Preis liegt. */
  compareAtCents?: number | null;
  /** Sprache fuer das Zahlenformat (Shop: aktuelle Sprache; Verwaltung: "de"). */
  locale?: string;
  currency?: string;
  /** Texte fuer Screenreader; im Shop aus "common" (price.sale / price.regular). */
  labels?: { sale: string; regular: string };
  size?: "sm" | "md" | "lg";
  className?: string;
};

const sizeClasses = { sm: "text-sm", md: "text-base", lg: "text-2xl" } as const;

/** Preis mit optionalem Streichpreis. Der Streichpreis ist als <del> ausgezeichnet und fuer Screenreader benannt. */
export function Price({
  cents,
  compareAtCents,
  locale = "it",
  currency = "EUR",
  labels = { sale: "Aktueller Preis", regular: "Regulärer Preis" },
  size = "md",
  className,
}: PriceProps) {
  const reduced = typeof compareAtCents === "number" && compareAtCents > cents;
  return (
    <span className={cn("inline-flex flex-wrap items-baseline gap-x-2 tabular-nums", sizeClasses[size], className)}>
      {reduced ? <span className="sr-only">{labels.sale}: </span> : null}
      <span className="font-semibold text-foreground">{formatMoney(cents, locale, currency)}</span>
      {reduced ? (
        <>
          <span className="sr-only">{labels.regular}: </span>
          <del className="text-[0.85em] font-normal text-subtle">{formatMoney(compareAtCents, locale, currency)}</del>
        </>
      ) : null}
    </span>
  );
}
