import type { Metadata } from "next";
import { Package } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { firstParam, pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { OrderSummaryCard } from "@/components/shop/account/order-parts";
import { AccountPageHeader } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/layout";
import { Pagination } from "@/components/ui/navigation";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { pageCountOf } from "@/lib/ui/pagination";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { listOrdersForUser } from "@/server/orders";
import { listPaymentStatusesForUser } from "@/server/service";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const PAGE_SIZE = 10;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("orders.title") };
}

/** Bestellungen des angemeldeten Kontos, neueste zuerst. */
export default async function AccountOrdersPage({ params, searchParams }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.orders);
  const query = await searchParams;

  const [t, tc, orders, paymentStatuses] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getTranslations({ locale, namespace: "common" }),
    listOrdersForUser(user.id),
    listPaymentStatusesForUser(user.id),
  ]);

  const pageCount = pageCountOf(orders.length, PAGE_SIZE);
  const requested = Number.parseInt(firstParam(query.page) ?? "1", 10);
  const page = Number.isFinite(requested) ? Math.min(Math.max(1, requested), pageCount) : 1;
  const visible = orders.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <>
      <AccountPageHeader title={t("orders.title")} description={orders.length > 0 ? t("orders.intro", { count: orders.length }) : undefined} />

      {orders.length === 0 ? (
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
            {visible.map((order) => (
              <li key={order.id}>
                <OrderSummaryCard order={order} locale={locale} paymentStatus={paymentStatuses[order.id] ?? null} />
              </li>
            ))}
          </ul>
          <Pagination
            page={page}
            pageCount={pageCount}
            hrefFor={(target) => (target === 1 ? ACCOUNT_ROUTES.orders : `${ACCOUNT_ROUTES.orders}?page=${target}`)}
            linkComponent={Link}
            labels={{
              label: tc("pagination.label"),
              previous: tc("pagination.previous"),
              next: tc("pagination.next"),
              page: (target) => tc("pagination.page", { page: target }),
              current: (target) => tc("pagination.current", { page: target }),
            }}
          />
        </>
      )}
    </>
  );
}
