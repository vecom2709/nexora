import type { Metadata } from "next";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { firstParam, limitByIp, pageLocale } from "@/components/shop/account/guard";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { TicketStatusBadge, TicketThread } from "@/components/shop/service/parts";
import { TicketReplyForm } from "@/components/shop/service/service-forms";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { DomainError } from "@/server/contracts";
import { getTicketForCustomer } from "@/server/service";

type PageProps = { params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Persoenliche Seite: nie indexieren, Token nicht als Referrer weitergeben. */
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("support.thread.metaTitle"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** Gastzugang zu einem Ticket ueber Nummer + Zugriffstoken (Link aus der Eingangsbestaetigung). */
export default async function GuestTicketPage({ params, searchParams }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const query = await searchParams;
  const number = (firstParam(query.number) ?? "").slice(0, 40);
  const token = (firstParam(query.token) ?? "").slice(0, 256);
  const justCreated = firstParam(query.created) === "1";
  const [t, format] = await Promise.all([getTranslations({ locale, namespace: "account" }), getFormatter({ locale })]);

  let limited = false;
  try {
    // Erschwert das Durchprobieren von Tokens.
    await limitByIp("guest-ticket-view", 60, 15 * 60);
  } catch (error) {
    if (error instanceof DomainError && error.code === "rate_limited") limited = true;
    else throw error;
  }
  const ticket = !limited && number && token ? await getTicketForCustomer({ number, accessToken: token }) : null;

  if (!ticket) {
    return (
      <Container size="narrow" className="flex flex-col gap-6 py-10 lg:py-14">
        <h1 className="font-display text-3xl font-medium tracking-display text-foreground">{t("support.guest.linkInvalidTitle")}</h1>
        <Alert tone={limited ? "warning" : "info"}>{limited ? t("support.guest.rateLimited") : t("support.guest.linkInvalidText")}</Alert>
        <div>
          <Button asChild variant="outline">
            <Link href={ACCOUNT_ROUTES.guestSupport}>{t("support.guest.newRequest")}</Link>
          </Button>
        </div>
      </Container>
    );
  }

  return (
    <Container size="narrow" className="flex flex-col gap-8 py-10 lg:py-14">
      <header className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">{t("support.number", { number: ticket.number })}</p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-2xl font-medium tracking-display text-foreground sm:text-3xl">{ticket.subject}</h1>
          <TicketStatusBadge status={ticket.status} locale={locale} />
        </div>
        <p className="text-sm text-muted-foreground">
          {t("support.thread.createdOn", { number: ticket.number, date: format.dateTime(ticket.createdAt, { dateStyle: "long", timeStyle: "short" }) })}
        </p>
      </header>
      {justCreated ? (
        <Alert tone="success" live title={t("support.thread.created", { number: ticket.number })}>
          {t("support.guest.keepLink")}
        </Alert>
      ) : null}
      <section aria-labelledby="guest-ticket-messages" className="flex flex-col gap-4">
        <h2 id="guest-ticket-messages" className="text-lg font-semibold text-foreground">
          {t("support.thread.messages")}
        </h2>
        <TicketThread messages={ticket.messages} locale={locale} />
      </section>
      <section aria-labelledby="guest-ticket-reply" className="flex flex-col gap-4">
        <h2 id="guest-ticket-reply" className="text-lg font-semibold text-foreground">
          {t("support.thread.replyTitle")}
        </h2>
        {ticket.status === "closed" ? (
          <Alert tone="info">{t("support.thread.closed")}</Alert>
        ) : (
          <>
            {ticket.status === "resolved" ? <Alert tone="info">{t("support.thread.resolved")}</Alert> : null}
            <TicketReplyForm number={ticket.number} token={token} />
          </>
        )}
      </section>
    </Container>
  );
}
