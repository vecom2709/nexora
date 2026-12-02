import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PackageX } from "lucide-react";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { firstParam, pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { AccountPageHeader, AccountSection } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { returnDeadlineText } from "@/components/shop/service/deadline";
import { ReturnForm } from "@/components/shop/service/service-forms";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/layout";
import { Breadcrumbs } from "@/components/ui/navigation";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { DomainError } from "@/server/contracts";
import { listOrdersForUser } from "@/server/orders";
import { getReturnEligibility, type ReturnEligibility } from "@/server/service";

type PageProps = { params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const RETURNABLE = ["paid", "processing", "shipped", "delivered", "partially_refunded"];

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("returns.new.metaTitle") };
}

async function eligibilityOrNull(orderId: string, userId: string): Promise<ReturnEligibility | null> {
  try {
    return await getReturnEligibility({ orderId, userId });
  } catch (error) {
    if (error instanceof DomainError && error.code === "order_not_found") return null;
    throw error;
  }
}

/** Retoure/Reklamation beantragen: erst Bestellung waehlen, dann Positionen und Mengen. Nur eigene Bestellungen. */
export default async function NewReturnPage({ params, searchParams }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const orderId = firstParam((await searchParams).order) ?? "";
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.returnNew(orderId || undefined));
  const [t, tc, format] = await Promise.all([getTranslations({ locale, namespace: "account" }), getTranslations({ locale, namespace: "common" }), getFormatter({ locale })]);

  const breadcrumbs = <Breadcrumbs label={tc("a11y.breadcrumb")} linkComponent={Link} items={[{ label: t("returns.title"), href: ACCOUNT_ROUTES.returns }, { label: t("returns.new.title") }]} />;

  if (!orderId) {
    const orders = (await listOrdersForUser(user.id)).filter((order) => RETURNABLE.includes(order.status)).slice(0, 30);
    return (
      <>
        {breadcrumbs}
        <AccountPageHeader title={t("returns.new.title")} description={t("returns.new.chooseOrder")} />
        {orders.length === 0 ? (
          <EmptyState icon={<PackageX />} title={t("returns.new.chooseOrderEmptyTitle")} description={t("returns.new.chooseOrderEmpty")} />
        ) : (
          <ul className="flex flex-col gap-3">
            {orders.map((order) => (
              <li key={order.id}>
                <Card>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="flex flex-col text-sm">
                      <span className="font-medium text-foreground">{t("orders.number", { number: order.number })}</span>
                      <span className="text-muted-foreground">{format.dateTime(order.createdAt, { dateStyle: "long" })}</span>
                    </div>
                    <Link href={ACCOUNT_ROUTES.returnNew(order.id)} className={buttonVariants({ variant: "outline", size: "sm" })}>
                      {t("returns.new.choose")}
                    </Link>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  const eligibility = await eligibilityOrNull(orderId, user.id);
  if (!eligibility) notFound();
  const deadlineText = await returnDeadlineText(eligibility, locale);
  const anything = eligibility.items.some((item) => item.available > 0);
  const possible = eligibility.blockers.length === 0 && (eligibility.withdrawalOpen || eligibility.complaintOpen) && anything;

  return (
    <>
      {breadcrumbs}
      <AccountPageHeader
        title={t("returns.new.title")}
        description={t("returns.new.forOrder", { number: eligibility.orderNumber })}
        actions={
          <Link href={ACCOUNT_ROUTES.order(eligibility.orderId)} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            {t("returns.new.backToOrder")}
          </Link>
        }
      />
      {possible ? (
        <AccountSection id="return-form" title={t("returns.form.title")}>
          <ReturnForm
            orderId={eligibility.orderId}
            items={eligibility.items.map(({ orderItemId, name, variantTitle, quantity, available }) => ({ orderItemId, name, variantTitle, quantity, available }))}
            withdrawalOpen={eligibility.withdrawalOpen}
            complaintOpen={eligibility.complaintOpen}
            withdrawalDays={eligibility.withdrawalDays}
            deadlineText={deadlineText}
          />
        </AccountSection>
      ) : (
        <Alert tone="info" title={t("returns.form.notPossible")}>
          {!anything && eligibility.blockers.length === 0 ? t("returns.form.nothingLeft") : deadlineText}
        </Alert>
      )}
    </>
  );
}
