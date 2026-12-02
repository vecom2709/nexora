import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { firstParam, requireAccountUser } from "@/components/shop/account/guard";
import { AccountPageHeader, AccountSection } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { TicketStatusBadge, TicketThread } from "@/components/shop/service/parts";
import { TicketReplyForm } from "@/components/shop/service/service-forms";
import { Alert } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { DataList } from "@/components/ui/data-display";
import { Breadcrumbs } from "@/components/ui/navigation";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { getTicketForCustomer } from "@/server/service";

type PageProps = { params: Promise<{ locale: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("support.thread.metaTitle") };
}

/** Verlauf einer eigenen Anfrage mit Antwortformular. Fremde oder unbekannte IDs ergeben 404. */
export default async function AccountTicketPage({ params, searchParams }: PageProps) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.supportTicket(id));
  const ticket = await getTicketForCustomer({ ticketId: id, userId: user.id });
  if (!ticket) notFound();
  const justCreated = firstParam((await searchParams).created) === "1";
  const [t, tc, format] = await Promise.all([getTranslations({ locale, namespace: "account" }), getTranslations({ locale, namespace: "common" }), getFormatter({ locale })]);

  return (
    <>
      <Breadcrumbs label={tc("a11y.breadcrumb")} linkComponent={Link} items={[{ label: t("support.title"), href: ACCOUNT_ROUTES.support }, { label: ticket.number }]} />
      <AccountPageHeader
        title={ticket.subject}
        description={t("support.thread.createdOn", { number: ticket.number, date: format.dateTime(ticket.createdAt, { dateStyle: "long", timeStyle: "short" }) })}
        actions={<TicketStatusBadge status={ticket.status} locale={locale} />}
      />
      {justCreated ? (
        <Alert tone="success" live>
          {t("support.thread.created", { number: ticket.number })}
        </Alert>
      ) : null}
      <Card>
        <CardContent className="p-5">
          <DataList
            layout="grid"
            items={[
              { key: "type", label: t("support.thread.type"), value: t(`support.types.${ticket.type}`) },
              {
                key: "order",
                label: t("support.thread.order"),
                value: ticket.orderId && ticket.orderNumber ? (
                  <Link href={ACCOUNT_ROUTES.order(ticket.orderId)} className="rounded-xs text-accent underline underline-offset-4">
                    {ticket.orderNumber}
                  </Link>
                ) : (
                  t("support.thread.noOrder")
                ),
              },
            ]}
          />
        </CardContent>
      </Card>
      <AccountSection id="ticket-messages" title={t("support.thread.messages")}>
        <TicketThread messages={ticket.messages} locale={locale} />
      </AccountSection>
      <AccountSection id="ticket-reply" title={t("support.thread.replyTitle")}>
        {ticket.status === "closed" ? (
          <Alert tone="info">{t("support.thread.closed")}</Alert>
        ) : (
          <>
            {ticket.status === "resolved" ? <Alert tone="info">{t("support.thread.resolved")}</Alert> : null}
            <TicketReplyForm ticketId={ticket.id} />
          </>
        )}
      </AccountSection>
    </>
  );
}
