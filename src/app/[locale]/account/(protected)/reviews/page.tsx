import type { Metadata } from "next";
import { Star } from "lucide-react";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { AccountPageHeader } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { ReviewForm } from "@/components/shop/service/service-forms";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { listReviewableItems } from "@/server/reviews";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("reviews.metaTitle") };
}

/** Bewertungen nur fuer eigene, bezahlte Bestellpositionen (ReviewsModule des Shop-Bereichs). */
export default async function AccountReviewsPage({ params }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.reviews);
  const [t, format, items] = await Promise.all([getTranslations({ locale, namespace: "account" }), getFormatter({ locale }), listReviewableItems(user.id)]);

  return (
    <>
      <AccountPageHeader title={t("reviews.title")} description={t("reviews.intro")} />
      {items.length === 0 ? (
        <EmptyState icon={<Star />} title={t("reviews.emptyTitle")} description={t("reviews.emptyText")} />
      ) : (
        <ul className="flex flex-col gap-4">
          {items.map((item) => (
            <li key={item.orderItemId}>
              <Card>
                <CardContent className="flex flex-col gap-4 p-5">
                  <div className="flex flex-col gap-1">
                    <h2 className="font-semibold text-foreground">{item.productName}</h2>
                    <p className="text-sm text-muted-foreground">
                      {t("reviews.order", { number: item.orderNumber })}
                      {item.deliveredAt ? ` · ${t("reviews.deliveredOn", { date: format.dateTime(item.deliveredAt, { dateStyle: "medium" }) })}` : ""}
                    </p>
                  </div>
                  <ReviewForm orderItemId={item.orderItemId} productName={item.productName} />
                  <p className="text-sm text-muted-foreground">
                    <Link
                      href={SHOP_ROUTES.review(item.productSlug, item.orderItemId)}
                      className="rounded-xs font-medium text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
                    >
                      {t("reviews.onProductPage")}
                    </Link>
                  </p>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
