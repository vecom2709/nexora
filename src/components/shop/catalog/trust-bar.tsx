import type { ReactNode } from "react";
import { LockKeyhole, RotateCcw, Truck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Container } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { EU_COUNTRIES, countryName } from "@/lib/countries";
import { SHOP_ROUTES } from "@/lib/ui/routes";

export type TrustBarProps = {
  /** settings.legal.withdrawalDays */
  withdrawalDays: number;
  /** settings.shop.shipToCountries */
  shipToCountries: readonly string[];
};

const linkClasses = "rounded-xs text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover";

function TrustItem({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-4">
      <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent [&_svg]:size-5">
        {icon}
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-base font-semibold text-foreground">{title}</h3>
        <p className="text-sm leading-relaxed text-muted-foreground">{children}</p>
      </div>
    </li>
  );
}

/**
 * Vertrauensleiste der Startseite. Enthaelt ausschliesslich Aussagen, die aus dem System folgen:
 * Zahlung ueber Stripe, Widerrufsfrist und Lieferlaender aus den Einstellungen.
 */
export function TrustBar({ withdrawalDays, shipToCountries }: TrustBarProps) {
  const t = useTranslations("home");
  const locale = useLocale();

  const countries = [...new Set(shipToCountries.map((code) => code.toUpperCase()))];
  const coversEu = EU_COUNTRIES.every((code) => countries.includes(code));
  const countryList = new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(
    countries.map((code) => countryName(code, locale)).sort((a, b) => a.localeCompare(b, locale)),
  );

  return (
    <section aria-labelledby="trust-heading" className="border-y border-border bg-surface">
      <Container className="py-10 sm:py-12">
        <h2 id="trust-heading" className="sr-only">
          {t("trust.heading")}
        </h2>
        <ul className="grid gap-8 md:grid-cols-3 md:gap-10">
          <TrustItem icon={<LockKeyhole />} title={t("trust.payment.title")}>
            {t("trust.payment.text")}
          </TrustItem>
          <TrustItem icon={<RotateCcw />} title={t("trust.withdrawal.title", { days: withdrawalDays })}>
            {t.rich("trust.withdrawal.text", {
              days: withdrawalDays,
              link: (chunks) => (
                <Link href={SHOP_ROUTES.legal.withdrawal} className={linkClasses}>
                  {chunks}
                </Link>
              ),
            })}
          </TrustItem>
          {countries.length > 0 ? (
            <TrustItem icon={<Truck />} title={coversEu ? t("trust.shipping.titleEu") : t("trust.shipping.title")}>
              {coversEu
                ? t.rich("trust.shipping.textEu", {
                    link: (chunks) => (
                      <Link href={SHOP_ROUTES.legal.shippingPayment} className={linkClasses}>
                        {chunks}
                      </Link>
                    ),
                  })
                : t.rich("trust.shipping.text", {
                    countries: countryList,
                    link: (chunks) => (
                      <Link href={SHOP_ROUTES.legal.shippingPayment} className={linkClasses}>
                        {chunks}
                      </Link>
                    ),
                  })}
            </TrustItem>
          ) : null}
        </ul>
      </Container>
    </section>
  );
}
