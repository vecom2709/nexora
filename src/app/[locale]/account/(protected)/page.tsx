import type { Metadata } from "next";
import { MapPin, Package } from "lucide-react";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { ResendVerificationButton } from "@/components/shop/account/account-forms";
import { pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { OrderSummaryCard } from "@/components/shop/account/order-parts";
import { AccountPageHeader, AccountSection, AddressBlock } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { getProfile, listAddresses } from "@/server/auth";
import { listOrdersForUser } from "@/server/orders";
import { listReviewableItems } from "@/server/reviews";
import { listReturnRequestsForUser, listTicketsForUser } from "@/server/service";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("overview.metaTitle") };
}

/** So viele bewertbare Artikel werden in der Uebersicht direkt verlinkt; alle stehen unter "Bewertungen". */
const REVIEWABLE_PREVIEW = 3;

const linkClass = "rounded-xs text-sm font-medium text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover";

/** Uebersicht des Kundenkontos: letzte Bestellungen, Standardadresse, Hinweis auf offene E-Mail-Bestaetigung. */
export default async function AccountOverviewPage({ params }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.overview);

  const [t, format, profile, orders, addresses, tickets, returns, reviewable] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getFormatter({ locale }),
    getProfile(user.id),
    listOrdersForUser(user.id),
    listAddresses(user.id),
    listTicketsForUser(user.id),
    listReturnRequestsForUser(user.id),
    listReviewableItems(user.id),
  ]);
  const openTickets = tickets.filter((ticket) => ticket.status !== "resolved" && ticket.status !== "closed").length;
  const awaitingReply = tickets.filter((ticket) => ticket.status === "waiting_customer").length;
  const openReturns = returns.filter((request) => request.status !== "closed" && request.status !== "rejected" && request.status !== "refunded").length;

  const recent = orders.slice(0, 3);
  const defaultAddress = addresses.find((address) => address.isDefault) ?? addresses[0] ?? null;

  return (
    <>
      <AccountPageHeader
        title={profile.name ? t("overview.greeting", { name: profile.name }) : t("overview.title")}
        description={t("overview.intro", { date: format.dateTime(profile.createdAt, { dateStyle: "long" }) })}
      />

      {profile.emailVerified ? null : (
        <Alert tone="warning" title={t("verification.title")}>
          <p>{t("verification.text", { email: profile.email })}</p>
          <div className="mt-3">
            <ResendVerificationButton />
          </div>
        </Alert>
      )}

      <AccountSection id="overview-orders" title={t("overview.recentOrders")}>
        {recent.length === 0 ? (
          <EmptyState
            icon={<Package />}
            title={t("orders.emptyTitle")}
            description={t("orders.emptyText")}
            action={
              <Button asChild>
                <Link href={SHOP_ROUTES.home}>{t("orders.emptyAction")}</Link>
              </Button>
            }
          />
        ) : (
          <>
            <ul className="flex flex-col gap-4">
              {recent.map((order) => (
                <li key={order.id}>
                  <OrderSummaryCard order={order} locale={locale} />
                </li>
              ))}
            </ul>
            <p>
              <Link href={ACCOUNT_ROUTES.orders} className={linkClass}>
                {t("overview.allOrders", { count: orders.length })}
              </Link>
            </p>
          </>
        )}
      </AccountSection>

      <AccountSection id="overview-service" title={t("overview.serviceTitle")}>
        {awaitingReply > 0 ? <Alert tone="info">{t("overview.awaitingReply", { count: awaitingReply })}</Alert> : null}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Card>
            <CardContent className="flex flex-col gap-2 p-5">
              <p className="font-semibold text-foreground">{t("nav.support")}</p>
              <p className="text-sm text-muted-foreground">{t("overview.openTickets", { count: openTickets })}</p>
              <Link href={ACCOUNT_ROUTES.support} className={linkClass}>
                {t("overview.toSupport")}
              </Link>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex flex-col gap-2 p-5">
              <p className="font-semibold text-foreground">{t("nav.returns")}</p>
              <p className="text-sm text-muted-foreground">{t("overview.openReturns", { count: openReturns })}</p>
              <Link href={ACCOUNT_ROUTES.returns} className={linkClass}>
                {t("overview.toReturns")}
              </Link>
            </CardContent>
          </Card>
          {reviewable.length > 0 ? (
            <Card className="sm:col-span-2">
              <CardContent className="flex flex-col gap-3 p-5">
                <p className="font-semibold text-foreground">{t("nav.reviews")}</p>
                <p className="text-sm text-muted-foreground">{t("overview.reviewable", { count: reviewable.length })}</p>
                <ul className="flex flex-col gap-1.5">
                  {reviewable.slice(0, REVIEWABLE_PREVIEW).map((item) => (
                    <li key={item.orderItemId}>
                      <Link href={SHOP_ROUTES.review(item.productSlug, item.orderItemId)} className={linkClass}>
                        {t("overview.reviewItem", { name: item.productName })}
                      </Link>
                    </li>
                  ))}
                </ul>
                {reviewable.length > REVIEWABLE_PREVIEW ? (
                  <Link href={ACCOUNT_ROUTES.reviews} className={linkClass}>
                    {t("overview.toReviews")}
                  </Link>
                ) : null}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </AccountSection>

      <AccountSection id="overview-address" title={t("overview.defaultAddress")}>
        {defaultAddress ? (
          <>
            <Card>
              <CardContent className="flex flex-col gap-3">
                {defaultAddress.isDefault ? (
                  <div>
                    <Badge tone="accent">{t("addresses.default")}</Badge>
                  </div>
                ) : null}
                <AddressBlock address={defaultAddress} locale={locale} />
              </CardContent>
            </Card>
            <p>
              <Link href={ACCOUNT_ROUTES.addresses} className={linkClass}>
                {t("overview.manageAddresses")}
              </Link>
            </p>
          </>
        ) : (
          <EmptyState
            icon={<MapPin />}
            title={t("addresses.emptyTitle")}
            description={t("addresses.emptyText")}
            action={
              <Button asChild variant="outline">
                <Link href={ACCOUNT_ROUTES.addressNew}>{t("addresses.add")}</Link>
              </Button>
            }
          />
        )}
      </AccountSection>
    </>
  );
}
