import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { pageLocale } from "@/components/shop/account/guard";
import { localePath } from "@/components/shop/account/next-path";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { GuestTicketForm } from "@/components/shop/service/service-forms";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Container } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { getCurrentUser } from "@/server/auth";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("support.guest.metaTitle"), description: t("support.guest.intro") };
}

/** Kontaktformular des Kundenservice fuer Gaeste; Angemeldete werden ins Konto verwiesen. */
export default async function GuestSupportPage({ params }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const [t, user] = await Promise.all([getTranslations({ locale, namespace: "account" }), getCurrentUser().catch(() => null)]);

  return (
    <Container size="narrow" className="flex flex-col gap-8 py-10 lg:py-14">
      <header className="flex flex-col gap-3">
        <h1 className="font-display text-3xl font-medium tracking-display text-foreground sm:text-4xl">{t("support.guest.title")}</h1>
        <p className="text-muted-foreground">{t("support.guest.intro")}</p>
      </header>
      {user ? (
        <Alert tone="info" title={t("support.guest.signedIn")}>
          <div className="mt-3">
            <Button asChild>
              <Link href={ACCOUNT_ROUTES.supportNew()}>{t("support.guest.toAccount")}</Link>
            </Button>
          </div>
        </Alert>
      ) : (
        <Card>
          <CardContent className="p-5 sm:p-8">
            <GuestTicketForm privacyHref={localePath(locale, SHOP_ROUTES.legal.privacy)} />
          </CardContent>
        </Card>
      )}
      <p className="text-sm text-muted-foreground">
        {t("support.guest.returnsHint")}{" "}
        <Link href={ACCOUNT_ROUTES.guestReturns} className="rounded-xs font-medium text-accent underline underline-offset-4">
          {t("support.guest.returnsLink")}
        </Link>
      </p>
    </Container>
  );
}
