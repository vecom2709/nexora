import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { AuthShell } from "@/components/shop/account/parts";
import { localizedPath } from "@/i18n/alternates";
import { isLocale } from "@/lib/countries";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { NewsletterForm } from "./_components/forms";
import { marketingTexts } from "./_lib/i18n";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: marketingTexts(locale, "newsletter").metaTitle };
}

/** Newsletter-Anmeldung (Double-Opt-in). */
export default async function NewsletterPage({ params }: PageProps) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const t = marketingTexts(locale, "newsletter");
  return (
    <AuthShell eyebrow={t.eyebrow} title={t.title} description={t.intro}>
      <NewsletterForm
        locale={locale}
        privacyHref={localizedPath(SHOP_ROUTES.legal.privacy, locale)}
        texts={{
          emailLabel: t.emailLabel,
          consentLabel: t.consentLabel,
          privacyHint: t.privacyHint,
          privacyLink: t.privacyLink,
          submit: t.submit,
          successTitle: t.successTitle,
          successText: t.successText,
          honeypot: t.honeypot,
        }}
      />
    </AuthShell>
  );
}
