import type { Metadata } from "next";
import { Download, RotateCcw } from "lucide-react";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { firstParam, pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { AccountPageHeader, safeExternalUrl } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { ReturnStatusBadge } from "@/components/shop/service/parts";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { isReturnReason, listReturnRequestsForUser } from "@/server/service";

type PageProps = { params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("returns.metaTitle") };
}

/** Retouren und Reklamationen des Kontos mit Status, Positionen und Hinweisen des Kundenservice. */
export default async function AccountReturnsPage({ params, searchParams }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.returns);
  const created = (firstParam((await searchParams).created) ?? "").slice(0, 40);

  const [t, format, requests] = await Promise.all([getTranslations({ locale, namespace: "account" }), getFormatter({ locale }), listReturnRequestsForUser(user.id)]);

  return (
    <>
      <AccountPageHeader
        title={t("returns.title")}
        description={t("returns.intro")}
        actions={
          <Button asChild>
            <Link href={ACCOUNT_ROUTES.returnNew()}>{t("returns.newAction")}</Link>
          </Button>
        }
      />

      {/^R-\d{4}-\d{6}$/.test(created) ? (
        <Alert tone="success" live title={t("returns.form.successTitle")}>
          {t("returns.form.success", { number: created })}
        </Alert>
      ) : null}

      {requests.length === 0 ? (
        <EmptyState
          icon={<RotateCcw />}
          title={t("returns.emptyTitle")}
          description={t("returns.emptyText")}
          action={
            <Button asChild variant="outline">
              <Link href={ACCOUNT_ROUTES.orders}>{t("returns.toOrders")}</Link>
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-4">
          {requests.map((request) => {
            const label = safeExternalUrl(request.labelUrl);
            return (
              <li key={request.id}>
                <Card>
                  <CardContent className="flex flex-col gap-4 p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 flex-col gap-1">
                        <h2 className="font-semibold text-foreground">
                          {t("returns.number", { number: request.number })} · {t(`returns.kinds.${request.kind}`)}
                        </h2>
                        <p className="text-sm text-muted-foreground">
                          <Link href={ACCOUNT_ROUTES.order(request.orderId)} className="rounded-xs underline underline-offset-4">
                            {t("returns.order", { number: request.orderNumber })}
                          </Link>
                          {" · "}
                          {t("returns.createdOn", { date: format.dateTime(request.createdAt, { dateStyle: "long" }) })}
                        </p>
                      </div>
                      <ReturnStatusBadge status={request.status} locale={locale} />
                    </div>
                    <p className="text-sm text-foreground">{t(`returns.statusHelp.${request.status}`)}</p>
                    <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                      {request.items.map((item) => (
                        <li key={item.orderItemId}>
                          {item.quantity} × {item.name}
                        </li>
                      ))}
                    </ul>
                    <p className="text-sm text-muted-foreground">
                      {t("returns.reasonLabel")}: {isReturnReason(request.reason) ? t(`returns.reasons.${request.reason}`) : request.reason}
                    </p>
                    {request.staffNote ? (
                      <div className="rounded-lg bg-muted p-3 text-sm">
                        <p className="font-medium text-foreground">{t("returns.staffNote")}</p>
                        <p className="whitespace-pre-line text-foreground">{request.staffNote}</p>
                      </div>
                    ) : null}
                    {label && request.status === "approved" ? (
                      <div>
                        <a href={label} target="_blank" rel="noopener noreferrer nofollow" className={buttonVariants({ variant: "outline", size: "sm" })}>
                          <Download aria-hidden="true" className="size-4" />
                          {t("returns.label")}
                        </a>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
