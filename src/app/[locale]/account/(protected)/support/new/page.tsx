import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { firstParam, pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { AccountPageHeader } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { AccountTicketForm } from "@/components/shop/service/service-forms";
import { Card, CardContent } from "@/components/ui/card";
import { Breadcrumbs } from "@/components/ui/navigation";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { listOrdersForUser } from "@/server/orders";

type PageProps = { params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("support.new.metaTitle") };
}

/** Neue Anfrage (auch Reklamation mit Bestellbezug). Bestellauswahl nur aus den eigenen Bestellungen. */
export default async function NewTicketPage({ params, searchParams }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const query = await searchParams;
  const orderParam = firstParam(query.order) ?? "";
  const typeParam = firstParam(query.type) ?? "";
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.supportNew({ orderId: orderParam || undefined, type: typeParam || undefined }));
  const [t, tc, orders] = await Promise.all([getTranslations({ locale, namespace: "account" }), getTranslations({ locale, namespace: "common" }), listOrdersForUser(user.id)]);
  const options = orders.slice(0, 50).map((order) => ({ value: order.id, label: t("orders.number", { number: order.number }) }));
  // Nur eine eigene Bestellung vorbelegen; fremde IDs aus der Adresse werden ignoriert.
  const defaultOrderId = options.some((option) => option.value === orderParam) ? orderParam : undefined;

  return (
    <>
      <Breadcrumbs label={tc("a11y.breadcrumb")} linkComponent={Link} items={[{ label: t("support.title"), href: ACCOUNT_ROUTES.support }, { label: t("support.new.title") }]} />
      <AccountPageHeader title={typeParam === "complaint" ? t("support.new.complaintTitle") : t("support.new.title")} description={t("support.new.intro")} />
      <Card>
        <CardContent className="p-5 sm:p-6">
          <AccountTicketForm orders={options} defaultOrderId={defaultOrderId} defaultType={typeParam} />
        </CardContent>
      </Card>
    </>
  );
}
