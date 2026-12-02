import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ProfileForm, ResendVerificationButton } from "@/components/shop/account/account-forms";
import { firstParam, pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { AccountPageHeader } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { LOCALE_NAMES } from "@/i18n/routing";
import { isLocale, SUPPORTED_LOCALES } from "@/lib/countries";
import { getProfile } from "@/server/auth";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("profile.title") };
}

/** Profil: Name, Sprache der Mails und des Shops, Werbeeinwilligung. Die E-Mail-Adresse ist nicht aenderbar. */
export default async function AccountProfilePage({ params, searchParams }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.profile);
  const query = await searchParams;

  const [t, profile] = await Promise.all([getTranslations({ locale, namespace: "account" }), getProfile(user.id)]);

  return (
    <>
      <AccountPageHeader
        title={t("profile.title")}
        description={t("profile.intro")}
        actions={
          profile.emailVerified ? (
            <Badge tone="success" dot>
              {t("verification.verified")}
            </Badge>
          ) : (
            <Badge tone="warning" dot>
              {t("verification.pending")}
            </Badge>
          )
        }
      />

      {profile.emailVerified ? null : (
        <Alert tone="warning" title={t("verification.title")}>
          <p>{t("verification.text", { email: profile.email })}</p>
          <div className="mt-3">
            <ResendVerificationButton />
          </div>
        </Alert>
      )}

      <Card>
        <CardContent className="p-5 sm:p-8">
          <ProfileForm
            name={profile.name ?? ""}
            email={profile.email}
            language={isLocale(profile.locale) ? profile.locale : locale}
            marketingConsent={profile.marketingConsent}
            languages={SUPPORTED_LOCALES.map((code) => ({ value: code, label: LOCALE_NAMES[code] }))}
            justSaved={firstParam(query.saved) === "1"}
          />
        </CardContent>
      </Card>
    </>
  );
}
