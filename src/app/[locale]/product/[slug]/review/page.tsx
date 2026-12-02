import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MessageSquareOff } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { requireAccountUser } from "@/components/shop/account/guard";
import { decodeSlug } from "@/components/shop/catalog/data";
import { ReviewForm } from "@/components/shop/product/review-form";
import { Button } from "@/components/ui/button";
import { Container, EmptyState, SectionHeading } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { getReviewableItem, REVIEW_AUTHOR_MAX, REVIEW_BODY_MAX, REVIEW_TITLE_MAX } from "@/server/reviews";

type PageProps = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "reviews" });
  return { title: t("form.pageTitle"), robots: { index: false, follow: false } };
}

/**
 * Bewertung einer Bestellposition (Link aus Kundenkonto bzw. E-Mail nach der Zustellung).
 * Nur fuer den angemeldeten Besteller und nur, solange die Position noch nicht bewertet ist.
 */
export default async function ReviewPage({ params, searchParams }: PageProps) {
  const [{ locale, slug: rawSlug }, query] = await Promise.all([params, searchParams]);
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const slug = decodeSlug(rawSlug);
  if (!slug) notFound();
  const rawItem = Array.isArray(query.item) ? query.item[0] : query.item;
  const orderItemId = (rawItem ?? "").trim();

  const user = await requireAccountUser(locale, SHOP_ROUTES.review(slug, orderItemId));
  const [t, item] = await Promise.all([getTranslations({ locale, namespace: "reviews" }), getReviewableItem(user.id, orderItemId)]);

  return (
    <Container size="prose" className="flex flex-col gap-8 py-8 sm:py-12">
      {item && item.productSlug === slug ? (
        <>
          <SectionHeading
            as="h1"
            eyebrow={t("form.eyebrow", { order: item.orderNumber })}
            title={t("form.heading", { name: item.productName })}
            description={t("form.intro")}
          />
          <ReviewForm orderItemId={item.orderItemId} productSlug={item.productSlug} limits={{ title: REVIEW_TITLE_MAX, body: REVIEW_BODY_MAX, author: REVIEW_AUTHOR_MAX }} />
        </>
      ) : (
        <EmptyState
          icon={<MessageSquareOff />}
          title={t("form.unavailable.title")}
          description={t("form.unavailable.text")}
          action={
            <Button asChild variant="outline">
              <Link href={SHOP_ROUTES.account}>{t("form.unavailable.cta")}</Link>
            </Button>
          }
        />
      )}
    </Container>
  );
}
