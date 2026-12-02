import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CalendarClock, Mail, PackageOpen, RotateCcw, ShieldCheck, Wallet } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { buildLegalFacts } from "@/components/shop/legal/facts";
import { Container, SectionHeading } from "@/components/ui/layout";
import { localeAlternates } from "@/i18n/alternates";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { getSettings } from "@/server/settings";

type PageProps = { params: Promise<{ locale: string }> };

/** Inhalte aus den aktuellen Einstellungen (Widerrufsfrist, Anschrift, Kontakt). */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "catalog" });
  return { title: t("returnsInfo.title"), description: t("returnsInfo.description"), alternates: localeAlternates(SHOP_ROUTES.returnsInfo, locale) };
}

const linkClass = "rounded-xs font-medium text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover";

/**
 * Retoureninformationen in Kurzform. Massgeblich bleibt die Widerrufsbelehrung (Seite des Rechtsbereichs);
 * fehlende Stammdaten werden als "noch nicht hinterlegt" ausgewiesen, nie ergaenzt.
 */
export default async function ReturnsInfoPage({ params }: PageProps) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const [t, settings] = await Promise.all([getTranslations({ locale, namespace: "catalog" }), getSettings()]);
  const facts = buildLegalFacts(settings);
  const regionNames = new Intl.DisplayNames([locale], { type: "region" });
  const days = facts.withdrawalDays;

  const steps = [
    { icon: Mail, title: t("returnsInfo.steps.notify.title"), text: t("returnsInfo.steps.notify.text", { days }) },
    { icon: PackageOpen, title: t("returnsInfo.steps.send.title"), text: t("returnsInfo.steps.send.text") },
    { icon: Wallet, title: t("returnsInfo.steps.refund.title"), text: t("returnsInfo.steps.refund.text") },
  ];

  return (
    <Container size="prose" className="flex flex-col gap-10 py-8 sm:py-12">
      <SectionHeading as="h1" title={t("returnsInfo.title")} description={t("returnsInfo.description")} />

      <section aria-labelledby="returns-period" className="flex gap-4 rounded-xl border border-border bg-surface p-5">
        <CalendarClock aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-accent" />
        <div className="flex flex-col gap-1">
          <h2 id="returns-period" className="text-lg font-semibold text-foreground">
            {t("returnsInfo.period.title", { days })}
          </h2>
          <p className="text-sm text-muted-foreground">{t("returnsInfo.period.text", { days })}</p>
        </div>
      </section>

      <section aria-labelledby="returns-steps" className="flex flex-col gap-4">
        <h2 id="returns-steps" className="font-display text-2xl font-medium tracking-display text-foreground">
          {t("returnsInfo.steps.title")}
        </h2>
        <ol className="flex flex-col gap-4">
          {steps.map((step, index) => (
            <li key={step.title} className="flex gap-4">
              <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
                <step.icon className="size-4.5" />
              </span>
              <div className="flex flex-col gap-1">
                <h3 className="text-base font-semibold text-foreground">
                  <span className="sr-only">{index + 1}. </span>
                  {step.title}
                </h3>
                <p className="text-sm text-muted-foreground">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="text-sm text-muted-foreground">
          {t.rich("returnsInfo.account", { link: (chunks) => <Link href={SHOP_ROUTES.account} className={linkClass}>{chunks}</Link> })}
        </p>
      </section>

      <section aria-labelledby="returns-costs" className="flex flex-col gap-2">
        <h2 id="returns-costs" className="font-display text-2xl font-medium tracking-display text-foreground">
          {t("returnsInfo.costs.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{facts.returnCosts === "seller" ? t("returnsInfo.costs.seller") : t("returnsInfo.costs.consumer")}</p>
      </section>

      <section aria-labelledby="returns-address" className="flex flex-col gap-2">
        <h2 id="returns-address" className="font-display text-2xl font-medium tracking-display text-foreground">
          {t("returnsInfo.address.title")}
        </h2>
        {facts.hasPostalAddress ? (
          <address className="text-sm leading-relaxed text-foreground not-italic">
            {facts.company.legalName || facts.shopName ? <span className="block font-medium">{facts.company.legalName || facts.shopName}</span> : null}
            <span className="block">{facts.company.street}</span>
            <span className="block">{facts.company.cityLine}</span>
            {facts.company.country ? <span className="block">{regionNames.of(facts.company.country) ?? facts.company.country}</span> : null}
          </address>
        ) : (
          <p className="text-sm text-muted-foreground">{t("returnsInfo.address.missing")}</p>
        )}
        {facts.company.email ? (
          <p className="text-sm text-muted-foreground">
            {t("returnsInfo.address.contact")}{" "}
            <a href={`mailto:${facts.company.email}`} className={linkClass}>
              {facts.company.email}
            </a>
          </p>
        ) : null}
      </section>

      <section aria-labelledby="returns-defects" className="flex gap-4 rounded-xl border border-border p-5">
        <ShieldCheck aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-accent" />
        <div className="flex flex-col gap-1">
          <h2 id="returns-defects" className="text-lg font-semibold text-foreground">
            {t("returnsInfo.defects.title")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("returnsInfo.defects.text")}</p>
        </div>
      </section>

      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <RotateCcw aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          {t.rich("returnsInfo.legal", { link: (chunks) => <Link href={SHOP_ROUTES.legal.withdrawal} className={linkClass}>{chunks}</Link> })}
        </span>
      </p>
    </Container>
  );
}
