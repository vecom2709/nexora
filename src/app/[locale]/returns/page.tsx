import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { firstParam, limitByIp, pageLocale } from "@/components/shop/account/guard";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { returnDeadlineText } from "@/components/shop/service/deadline";
import { ReturnForm } from "@/components/shop/service/service-forms";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Container } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { DomainError } from "@/server/contracts";
import { getOrderByAccessToken } from "@/server/orders";
import { getReturnEligibility, type ReturnEligibility } from "@/server/service";

type PageProps = { params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("guestReturns.metaTitle"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

async function guestEligibility(number: string, token: string): Promise<ReturnEligibility | null> {
  const order = await getOrderByAccessToken(number, token);
  if (!order) return null;
  try {
    return await getReturnEligibility({ orderId: order.id, orderAccess: { orderNumber: number, accessToken: token } });
  } catch (error) {
    if (error instanceof DomainError && error.code === "order_not_found") return null;
    throw error;
  }
}

/**
 * Retoure fuer Gastbestellungen: Zugang ueber Bestellnummer + Zugriffstoken (Link aus der Bestellbestaetigung,
 * /returns?order=…&token=…). Ohne gueltigen Link: Hinweis auf Konto bzw. Kundenservice.
 */
export default async function GuestReturnsPage({ params, searchParams }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const query = await searchParams;
  const number = (firstParam(query.order) ?? "").slice(0, 40);
  const token = (firstParam(query.token) ?? "").slice(0, 256);
  const t = await getTranslations({ locale, namespace: "account" });

  let eligibility: ReturnEligibility | null = null;
  let invalid = false;
  if (number && token) {
    try {
      await limitByIp("guest-return-view", 60, 15 * 60);
      eligibility = await guestEligibility(number, token);
    } catch (error) {
      if (!(error instanceof DomainError && error.code === "rate_limited")) throw error;
    }
    invalid = eligibility === null;
  }

  if (!eligibility) {
    return (
      <Container size="narrow" className="flex flex-col gap-6 py-10 lg:py-14">
        <h1 className="font-display text-3xl font-medium tracking-display text-foreground sm:text-4xl">{t("guestReturns.title")}</h1>
        {invalid ? <Alert tone="warning">{t("guestReturns.linkInvalid")}</Alert> : null}
        <p className="text-muted-foreground">{t("guestReturns.intro")}</p>
        <div className="flex flex-wrap gap-3">
          <Button asChild>
            <Link href={ACCOUNT_ROUTES.login}>{t("guestReturns.signIn")}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={ACCOUNT_ROUTES.guestSupport}>{t("guestReturns.contact")}</Link>
          </Button>
        </div>
      </Container>
    );
  }

  const deadlineText = await returnDeadlineText(eligibility, locale);
  const anything = eligibility.items.some((item) => item.available > 0);
  const possible = eligibility.blockers.length === 0 && (eligibility.withdrawalOpen || eligibility.complaintOpen) && anything;

  return (
    <Container size="narrow" className="flex flex-col gap-8 py-10 lg:py-14">
      <header className="flex flex-col gap-3">
        <h1 className="font-display text-3xl font-medium tracking-display text-foreground sm:text-4xl">{t("guestReturns.title")}</h1>
        <p className="text-muted-foreground">{t("guestReturns.orderTitle", { number: eligibility.orderNumber })}</p>
      </header>
      {possible ? (
        <Card>
          <CardContent className="p-5 sm:p-8">
            <ReturnForm
              orderId={eligibility.orderId}
              items={eligibility.items.map(({ orderItemId, name, variantTitle, quantity, available }) => ({ orderItemId, name, variantTitle, quantity, available }))}
              withdrawalOpen={eligibility.withdrawalOpen}
              complaintOpen={eligibility.complaintOpen}
              withdrawalDays={eligibility.withdrawalDays}
              deadlineText={deadlineText}
              guest={{ orderNumber: eligibility.orderNumber, token }}
            />
          </CardContent>
        </Card>
      ) : (
        <Alert tone="info" title={t("returns.form.notPossible")}>
          {!anything && eligibility.blockers.length === 0 ? t("returns.form.nothingLeft") : deadlineText}
        </Alert>
      )}
    </Container>
  );
}
