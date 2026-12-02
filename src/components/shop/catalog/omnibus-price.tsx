import { useLocale, useTranslations } from "next-intl";
import { Price } from "@/components/ui/price";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/ui/cn";

export type OmnibusPriceProps = {
  cents: number;
  /** Vom Server nach Omnibus freigegebener Vorpreis (= belegter 30-Tage-Tiefstpreis) oder null. */
  compareAtCents: number | null;
  size?: "sm" | "md" | "lg";
  className?: string;
};

/** true, wenn ein Streichpreis gezeigt wird (Vorpreis ueber dem aktuellen Preis). */
export function showsReduction(cents: number, compareAtCents: number | null): compareAtCents is number {
  return compareAtCents !== null && compareAtCents > cents;
}

/**
 * Shop-Preis mit Omnibus-Hinweis: Der durchgestrichene Vorpreis ist der niedrigste Preis der letzten 30 Tage
 * (Art. 6a Preisangaben-RL) und wird sichtbar und fuer Screenreader so benannt.
 */
export function OmnibusPrice({ cents, compareAtCents, size, className }: OmnibusPriceProps) {
  const common = useTranslations("common");
  const locale = useLocale();
  const reduced = showsReduction(cents, compareAtCents);
  return (
    <span className={cn("flex flex-col gap-0.5", className)}>
      <Price
        cents={cents}
        compareAtCents={compareAtCents}
        locale={locale}
        size={size}
        labels={{ sale: common("price.sale"), regular: reduced ? common("price.lowest30") : common("price.regular") }}
      />
      {reduced ? (
        <span aria-hidden="true" className="text-xs text-muted-foreground">
          {common("price.lowest30Value", { price: formatMoney(compareAtCents, locale) })}
        </span>
      ) : null}
    </span>
  );
}
