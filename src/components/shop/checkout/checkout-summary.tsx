import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/ui/cn";
import { ProductThumb } from "./product-thumb";
import { TaxNotes } from "./tax-notes";
import type { QuoteView } from "./totals";

type CheckoutSummaryProps = {
  quote: QuoteView;
  /** Summen werden gerade neu berechnet. */
  updating?: boolean;
  /** Hinweis, dass die angegebene USt-IdNr. (noch) nicht bestaetigt ist und Steuer berechnet wird. */
  showVatNotConfirmed?: boolean;
  headingId: string;
};

/**
 * Vollstaendige Zusammenfassung unmittelbar vor dem Bestell-Button: Artikel, Mengen, Preise, Rabatt,
 * Versand, Gesamtbetrag und Steuerhinweis. Alle Betraege stammen aus quoteCheckout (Server).
 */
export function CheckoutSummary({ quote, updating = false, showVatNotConfirmed = false, headingId }: CheckoutSummaryProps) {
  const t = useTranslations("checkout");
  const locale = useLocale();
  const money = (cents: number) => formatMoney(cents, locale);
  const selected = quote.shippingOptions.find((option) => option.rateId === quote.selectedShippingRateId) ?? null;

  return (
    <div className="flex flex-col gap-5">
      <h2 id={headingId} className="font-display text-2xl font-medium tracking-display text-foreground">
        {t("summary.title")}
      </h2>

      <ul className="flex flex-col divide-y divide-border border-y border-border">
        {quote.lines.map((line) => (
          <li key={line.variantId} className="flex gap-4 py-4">
            <ProductThumb src={line.imageUrl} size={64} className={line.available ? undefined : "opacity-60"} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm">
              <p className="font-medium text-foreground">{line.name}</p>
              {line.variantTitle ? <p className="text-muted-foreground">{line.variantTitle}</p> : null}
              <p className="text-muted-foreground tabular-nums">
                {t("summary.quantityTimesPrice", { quantity: line.quantity, price: money(line.unitPriceCents) })}
              </p>
              {line.available ? null : (
                <p>
                  <Badge tone="danger">{t("summary.unavailable")}</Badge>
                </p>
              )}
            </div>
            <p className={cn("text-sm font-medium text-foreground tabular-nums", !line.available && "line-through opacity-60")}>
              {money(line.lineTotalCents)}
            </p>
          </li>
        ))}
      </ul>

      <div aria-live="polite" aria-busy={updating ? true : undefined} className={cn("flex flex-col gap-4 transition-opacity duration-150", updating && "opacity-60")}>
        <dl className="flex flex-col gap-2.5 text-sm">
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-muted-foreground">{t("summary.subtotal")}</dt>
            <dd className="font-medium text-foreground tabular-nums">{money(quote.subtotalCents)}</dd>
          </div>
          {quote.discountCents > 0 ? (
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground">{t("summary.discount", { code: quote.discountCode ?? "" })}</dt>
              <dd className="font-medium text-success tabular-nums">{money(-quote.discountCents)}</dd>
            </div>
          ) : null}
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-muted-foreground">
              {selected ? t("summary.shippingWith", { method: selected.name }) : t("summary.shipping")}
            </dt>
            <dd className={cn("tabular-nums", quote.shippingCents === null ? "text-muted-foreground" : "font-medium text-foreground")}>
              {quote.shippingCents === null ? t("summary.shippingPending") : quote.shippingCents === 0 ? t("summary.free") : money(quote.shippingCents)}
            </dd>
          </div>
          {quote.vatAdjustmentCents !== 0 ? (
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground">{quote.vatAdjustmentCents > 0 ? t("summary.vatAdded") : t("summary.vatRemoved")}</dt>
              <dd className="font-medium text-foreground tabular-nums">{money(quote.vatAdjustmentCents)}</dd>
            </div>
          ) : null}
          <div className="flex items-baseline justify-between gap-4 border-t border-border pt-4">
            <dt className="text-base font-semibold text-foreground">{t("summary.total")}</dt>
            <dd className="text-2xl font-semibold text-foreground tabular-nums">
              {quote.totalCents === null ? <span aria-label={t("summary.totalPending")}>–</span> : money(quote.totalCents)}
            </dd>
          </div>
        </dl>

        {quote.tax && quote.totalCents !== null ? (
          <TaxNotes treatment={quote.tax.treatment} taxCountry={quote.tax.taxCountry} breakdown={quote.tax.breakdown} locale={locale} />
        ) : (
          <p className="text-sm text-muted-foreground">{t("summary.totalPending")}</p>
        )}
        {showVatNotConfirmed ? <p className="text-sm text-muted-foreground">{t("tax.vatNotConfirmed")}</p> : null}
      </div>
    </div>
  );
}
