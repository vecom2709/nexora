import type { Metadata } from "next";
import { ChevronRight, LifeBuoy } from "lucide-react";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { AccountPageHeader } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { TicketStatusBadge } from "@/components/shop/service/parts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { listTicketsForUser } from "@/server/service";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("support.metaTitle") };
}

/** Anfragen des Kontos (Tickets) mit Status und letzter Aktivitaet. */
export default async function AccountSupportPage({ params }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.support);
  const [t, format, tickets] = await Promise.all([getTranslations({ locale, namespace: "account" }), getFormatter({ locale }), listTicketsForUser(user.id)]);

  return (
    <>
      <AccountPageHeader
        title={t("support.title")}
        description={t("support.intro")}
        actions={
          <Button asChild>
            <Link href={ACCOUNT_ROUTES.supportNew()}>{t("support.newAction")}</Link>
          </Button>
        }
      />
      {tickets.length === 0 ? (
        <EmptyState
          icon={<LifeBuoy />}
          title={t("support.emptyTitle")}
          description={t("support.emptyText")}
          action={
            <Button asChild variant="outline">
              <Link href={ACCOUNT_ROUTES.supportNew()}>{t("support.newAction")}</Link>
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {tickets.map((ticket) => (
            <li key={ticket.id}>
              <Card interactive className="relative">
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 p-5 pr-12">
                  <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
                    <p className="font-semibold text-foreground">
                      <Link href={ACCOUNT_ROUTES.supportTicket(ticket.id)} className="rounded-xs after:absolute after:inset-0 after:rounded-xl after:content-['']">
                        {ticket.subject}
                      </Link>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {[
                        t("support.number", { number: ticket.number }),
                        t(`support.types.${ticket.type}`),
                        ticket.orderNumber ? t("support.order", { number: ticket.orderNumber }) : null,
                        t("support.lastActivity", { date: format.dateTime(ticket.lastMessageAt ?? ticket.createdAt, { dateStyle: "medium", timeStyle: "short" }) }),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <TicketStatusBadge status={ticket.status} locale={locale} />
                </div>
                <ChevronRight aria-hidden="true" className="pointer-events-none absolute top-1/2 right-4 size-5 -translate-y-1/2 text-subtle" />
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
