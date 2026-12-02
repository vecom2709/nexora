import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CompareView } from "@/components/shop/product/compare-view";
import { Container, SectionHeading } from "@/components/ui/layout";
import { localeAlternates } from "@/i18n/alternates";
import { routing } from "@/i18n/routing";
import { SHOP_ROUTES } from "@/lib/ui/routes";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "catalog" });
  // Die Liste lebt im Browser des Besuchers: fuer Suchmaschinen ohne Inhalt.
  return { title: t("compare.title"), alternates: localeAlternates(SHOP_ROUTES.compare, locale), robots: { index: false, follow: true } };
}

export default async function ComparePage({ params }: PageProps) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "catalog" });
  return (
    <Container className="flex flex-col gap-8 py-8 sm:py-12">
      <SectionHeading as="h1" title={t("compare.title")} description={t("compare.description")} />
      <CompareView />
    </Container>
  );
}
