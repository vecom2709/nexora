import { BadgeCheck, FileText, ShieldCheck, Truck } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { formatMoney } from "@/lib/money";
import type { ProductShopDetails } from "@/server/catalog";
import type { PublicReview, RatingSummary } from "@/server/contracts";
import { formatAverage, RatingStars } from "./rating-stars";

/* ------------------------------------------------------------------ */
/* Bewertungen                                                         */
/* ------------------------------------------------------------------ */

/** Kurzanzeige unter dem Produktnamen - nur mit mindestens einer veroeffentlichten Bewertung. */
export function RatingSummaryLine({ summary }: { summary: RatingSummary }) {
  const t = useTranslations("reviews");
  const locale = useLocale();
  if (summary.count === 0 || summary.average === null) return null;
  const average = formatAverage(summary.average, locale);
  return (
    <a href="#reviews" className="inline-flex flex-wrap items-center gap-2 rounded-xs text-sm text-muted-foreground hover:text-foreground">
      <RatingStars value={summary.average} label={t("summary.stars", { average })} />
      <span aria-hidden="true" className="font-medium text-foreground tabular-nums">
        {average}
      </span>
      <span>{t("summary.count", { count: summary.count })}</span>
    </a>
  );
}

export type ReviewsSectionProps = { summary: RatingSummary; reviews: readonly PublicReview[]; total: number };

/** Bewertungsbereich: ausschliesslich veroeffentlichte Bewertungen aus zugestellten Bestellungen. */
export function ReviewsSection({ summary, reviews, total }: ReviewsSectionProps) {
  const t = useTranslations("reviews");
  const locale = useLocale();
  const format = useFormatter();
  const hasReviews = summary.count > 0 && summary.average !== null;
  return (
    <section id="reviews" aria-labelledby="reviews-heading" className="scroll-mt-24 border-t border-border pt-10">
      <h2 id="reviews-heading" className="font-display text-2xl font-medium tracking-display text-foreground sm:text-3xl">
        {t("section.title")}
      </h2>
      {hasReviews ? (
        <div className="mt-5 flex flex-col gap-8">
          <div className="flex flex-wrap items-center gap-3">
            <RatingStars value={summary.average ?? 0} label={t("summary.stars", { average: formatAverage(summary.average ?? 0, locale) })} />
            <p className="text-sm text-muted-foreground">
              <span className="text-lg font-semibold text-foreground tabular-nums">{formatAverage(summary.average ?? 0, locale)}</span>{" "}
              {t("summary.outOf")} · {t("summary.count", { count: summary.count })}
            </p>
          </div>
          <ul className="flex max-w-prose-wide flex-col divide-y divide-border">
            {reviews.map((review) => (
              <li key={review.id} className="flex flex-col gap-2 py-5 first:pt-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <RatingStars value={review.rating} size="sm" label={t("item.rating", { rating: review.rating })} />
                  {review.title ? <h3 className="text-base font-semibold text-foreground">{review.title}</h3> : null}
                </div>
                {review.body ? <p className="text-sm leading-relaxed whitespace-pre-line text-foreground">{review.body}</p> : null}
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span>{review.authorName ?? t("item.anonymous")}</span>
                  <span aria-hidden="true">·</span>
                  <time dateTime={review.createdAt.toISOString()}>{format.dateTime(review.createdAt, { dateStyle: "medium" })}</time>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-success">
                    <BadgeCheck aria-hidden="true" className="size-3.5" />
                    {t("item.verified")}
                  </span>
                </p>
              </li>
            ))}
          </ul>
          {total > reviews.length ? <p className="text-sm text-muted-foreground">{t("section.more", { shown: reviews.length, total })}</p> : null}
        </div>
      ) : (
        <p className="mt-4 max-w-prose-wide text-sm text-muted-foreground">{t("section.empty")}</p>
      )}
      <p className="mt-6 max-w-prose-wide text-xs text-muted-foreground">{t("section.policy")}</p>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Produktsicherheit (GPSR)                                            */
/* ------------------------------------------------------------------ */

function hasSafetyContent(details: ProductShopDetails): boolean {
  return Boolean(details.manufacturer || details.euResponsible || details.ceMarking || details.safetyDocUrl || details.safetyWarnings || details.careInstructions);
}

function Party({ title, party }: { title: string; party: NonNullable<ProductShopDetails["manufacturer"]> }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm font-semibold text-foreground">{title}</dt>
      <dd className="text-sm text-muted-foreground">
        <span className="block text-foreground">{party.name}</span>
        {party.address ? <span className="block whitespace-pre-line">{party.address}</span> : null}
        {party.email ? (
          <a href={`mailto:${party.email}`} className="rounded-xs text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
            {party.email}
          </a>
        ) : null}
      </dd>
    </div>
  );
}

/** Pflichtangaben nach VO (EU) 2023/988 - nur Felder mit echten Werten; ohne Angaben entfaellt der Abschnitt. */
export function SafetySection({ details }: { details: ProductShopDetails }) {
  const tProduct = useTranslations("product");
  if (!hasSafetyContent(details)) return null;
  return (
    <section aria-labelledby="safety-heading" className="border-t border-border pt-10">
      <h2 id="safety-heading" className="flex items-center gap-2 font-display text-2xl font-medium tracking-display text-foreground sm:text-3xl">
        <ShieldCheck aria-hidden="true" className="size-6 text-accent" />
        {tProduct("safety.title")}
      </h2>
      <dl className="mt-5 grid max-w-prose-wide gap-6 sm:grid-cols-2">
        {details.manufacturer ? <Party title={tProduct("safety.manufacturer")} party={details.manufacturer} /> : null}
        {details.euResponsible ? <Party title={tProduct("safety.euResponsible")} party={details.euResponsible} /> : null}
        {details.ceMarking ? (
          <div className="flex flex-col gap-1">
            <dt className="text-sm font-semibold text-foreground">{tProduct("safety.ce")}</dt>
            <dd className="text-sm text-muted-foreground">{tProduct("safety.ceYes")}</dd>
          </div>
        ) : null}
        {details.safetyDocUrl ? (
          <div className="flex flex-col gap-1">
            <dt className="text-sm font-semibold text-foreground">{tProduct("safety.document")}</dt>
            <dd className="text-sm">
              <a
                href={details.safetyDocUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center gap-1.5 rounded-xs text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
              >
                <FileText aria-hidden="true" className="size-4" />
                {tProduct("safety.documentLink")}
                <span className="sr-only"> ({tProduct("safety.newWindow")})</span>
              </a>
            </dd>
          </div>
        ) : null}
      </dl>
      {details.safetyWarnings ? (
        <div className="mt-6 max-w-prose-wide rounded-lg border border-warning/40 bg-warning-soft p-4">
          <h3 className="text-sm font-semibold text-foreground">{tProduct("safety.warnings")}</h3>
          <p className="mt-1 text-sm whitespace-pre-line text-foreground">{details.safetyWarnings}</p>
        </div>
      ) : null}
      {details.careInstructions ? (
        <div className="mt-6 max-w-prose-wide">
          <h3 className="text-sm font-semibold text-foreground">{tProduct("safety.care")}</h3>
          <p className="mt-1 text-sm whitespace-pre-line text-muted-foreground">{details.careInstructions}</p>
        </div>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Versand und Lieferzeit                                              */
/* ------------------------------------------------------------------ */

export type ShippingRateView = {
  id: string;
  name: string;
  countries: string[];
  allCountries: boolean;
  minWeightGrams: number;
  maxWeightGrams: number | null;
  priceCents: number;
  freeAboveCents: number | null;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
};

/**
 * Versandkosten und Lieferzeiten aus den aktiven Versandtarifen. Lieferzeit = Bearbeitungszeit des Lieferanten
 * (falls bekannt) + Versanddauer des Tarifs. Ohne Tarife: Hinweis, dass die Kosten an der Kasse berechnet werden.
 */
export function ShippingSection({ rates, leadTimeDays, weightGrams }: { rates: readonly ShippingRateView[]; leadTimeDays: number | null; weightGrams: number | null }) {
  const tProduct = useTranslations("product");
  const locale = useLocale();
  const regionNames = new Intl.DisplayNames([locale], { type: "region" });
  // Tarife, die fuer das Gewicht der guenstigsten Variante nicht gelten, werden nicht gezeigt.
  const applicable = rates.filter(
    (rate) => weightGrams === null || (weightGrams >= rate.minWeightGrams && (rate.maxWeightGrams === null || weightGrams <= rate.maxWeightGrams)),
  );
  const lead = leadTimeDays ?? 0;
  return (
    <section aria-labelledby="shipping-heading" className="border-t border-border pt-10">
      <h2 id="shipping-heading" className="flex items-center gap-2 font-display text-2xl font-medium tracking-display text-foreground sm:text-3xl">
        <Truck aria-hidden="true" className="size-6 text-accent" />
        {tProduct("shipping.title")}
      </h2>
      {applicable.length === 0 ? (
        <p className="mt-4 max-w-prose-wide text-sm text-muted-foreground">{tProduct("shipping.none")}</p>
      ) : (
        <div className="mt-5 max-w-prose-wide overflow-x-auto">
          <table className="w-full min-w-[32rem] border-collapse text-left text-sm">
            <caption className="sr-only">{tProduct("shipping.caption")}</caption>
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="py-2 pr-4 font-medium">
                  {tProduct("shipping.method")}
                </th>
                <th scope="col" className="py-2 pr-4 font-medium">
                  {tProduct("shipping.countries")}
                </th>
                <th scope="col" className="py-2 pr-4 font-medium">
                  {tProduct("shipping.cost")}
                </th>
                <th scope="col" className="py-2 font-medium">
                  {tProduct("shipping.delivery")}
                </th>
              </tr>
            </thead>
            <tbody>
              {applicable.map((rate) => {
                const min = rate.deliveryDaysMin + lead;
                const max = rate.deliveryDaysMax + lead;
                return (
                  <tr key={rate.id} className="border-b border-border align-top">
                    <th scope="row" className="py-3 pr-4 font-medium text-foreground">
                      {rate.name}
                    </th>
                    <td className="py-3 pr-4 text-muted-foreground">
                      {rate.allCountries
                        ? tProduct("shipping.allCountries")
                        : rate.countries.map((code) => regionNames.of(code) ?? code).join(", ")}
                    </td>
                    <td className="py-3 pr-4 text-foreground tabular-nums">
                      {rate.priceCents === 0 ? tProduct("shipping.free") : formatMoney(rate.priceCents, locale)}
                      {rate.freeAboveCents !== null && rate.priceCents > 0 ? (
                        <span className="block text-xs text-muted-foreground">{tProduct("shipping.freeAbove", { amount: formatMoney(rate.freeAboveCents, locale) })}</span>
                      ) : null}
                    </td>
                    <td className="py-3 text-foreground tabular-nums">{min === max ? tProduct("shipping.days", { days: max }) : tProduct("shipping.daysRange", { min, max })}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 max-w-prose-wide text-xs text-muted-foreground">
        {leadTimeDays !== null ? tProduct("shipping.leadTimeNote", { days: leadTimeDays }) : tProduct("shipping.noLeadTimeNote")}
      </p>
    </section>
  );
}
