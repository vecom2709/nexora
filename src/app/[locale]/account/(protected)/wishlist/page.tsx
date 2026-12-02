import type { Metadata } from "next";
import Image from "next/image";
import { Heart } from "lucide-react";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { AccountPageHeader } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { WishlistRemoveButton } from "@/components/shop/service/service-forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/layout";
import { Price } from "@/components/ui/price";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { getWishlist } from "@/server/wishlist";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("wishlist.metaTitle") };
}

/** Wunschliste des Kontos (WishlistModule des Shop-Bereichs). */
export default async function AccountWishlistPage({ params }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.wishlist);
  const [t, format, wishlist] = await Promise.all([getTranslations({ locale, namespace: "account" }), getFormatter({ locale }), getWishlist({ userId: user.id }, locale)]);
  const items = wishlist?.items ?? [];

  return (
    <>
      <AccountPageHeader title={t("wishlist.title")} description={t("wishlist.intro")} />
      {items.length === 0 ? (
        <EmptyState
          icon={<Heart />}
          title={t("wishlist.emptyTitle")}
          description={t("wishlist.emptyText")}
          action={
            <Button asChild variant="outline">
              <Link href={SHOP_ROUTES.home}>{t("wishlist.browse")}</Link>
            </Button>
          }
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {items.map((item) => (
            <li key={item.id}>
              <Card className="h-full">
                <CardContent className="flex h-full gap-4 p-4">
                  <div className="relative size-20 shrink-0 overflow-hidden rounded-lg bg-muted">
                    {item.imageUrl ? <Image src={item.imageUrl} alt={item.imageAlt ?? item.name} fill sizes="80px" className="object-cover" /> : null}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <Link href={SHOP_ROUTES.product(item.slug)} className="rounded-xs font-medium text-foreground underline-offset-4 hover:underline">
                      {item.name}
                    </Link>
                    <Price cents={item.fromPriceCents} locale={locale} />
                    {item.available ? null : (
                      <div>
                        <Badge tone="warning">{t("wishlist.unavailable")}</Badge>
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground">{t("wishlist.addedOn", { date: format.dateTime(item.addedAt, { dateStyle: "medium" }) })}</p>
                    <div className="mt-auto">
                      <WishlistRemoveButton productId={item.id} name={item.name} />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
