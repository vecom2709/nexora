import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminReplyForm, AdminTicketControls } from "@/components/admin/service/forms";
import { ADMIN_PRIORITY_TONES, ADMIN_TICKET_TONES, adminDateTime, ToneBadge } from "@/components/admin/service/parts";
import { SERVICE_ADMIN_ROUTES } from "@/components/admin/service/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { DataList } from "@/components/ui/data-display";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { can } from "@/lib/permissions";
import { cn } from "@/lib/ui/cn";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermissionOrRedirect } from "@/server/auth";
import { adminGetTicketDetail, listServiceAgents, TICKET_PRIORITIES, TICKET_STATUSES, TICKET_TRANSITIONS } from "@/server/service";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("service");
  return { title: t("ticket.metaTitle") };
}

type PageProps = { params: Promise<{ id: string }> };

/** Ticketdetail: Verlauf inkl. interner Notizen, Antwort/Notiz, Status, Zuweisung, Prioritaet. */
export default async function AdminTicketPage({ params }: PageProps) {
  const user = await requirePermissionOrRedirect("service.read", { loginPath: ADMIN_ROUTES.login });
  const { id } = await params;
  const ticket = await adminGetTicketDetail(id);
  if (!ticket) notFound();
  const canWrite = can(user.role, "service.write");
  const [t, common, locale, agents] = await Promise.all([getAdminTranslations("service"), getAdminTranslations("common"), getAdminLocale(), canWrite ? listServiceAgents() : Promise.resolve([])]);
  const dateTime = adminDateTime(locale);
  const statusOptions = TICKET_STATUSES.filter((s) => s === ticket.status || TICKET_TRANSITIONS[ticket.status].includes(s)).map((value) => ({ value, label: common(`status.ticket.${value}`) }));

  return (
    <>
      <AdminPageHeader
        title={ticket.subject}
        description={`${ticket.number} · ${common(`status.ticketType.${ticket.type}`)}`}
        breadcrumbs={[{ label: t("ticket.back"), href: SERVICE_ADMIN_ROUTES.inbox }, { label: ticket.number }]}
        actions={
          <div className="flex flex-wrap gap-2">
            <ToneBadge tone={ADMIN_TICKET_TONES[ticket.status]}>{common(`status.ticket.${ticket.status}`)}</ToneBadge>
            <ToneBadge tone={ADMIN_PRIORITY_TONES[ticket.priority]}>{common(`status.priority.${ticket.priority}`)}</ToneBadge>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="ticket-messages" className="flex flex-col gap-3">
            <h2 id="ticket-messages" className="text-base font-semibold text-foreground">
              {t("ticket.messages")}
            </h2>
            <ol className="flex flex-col gap-3">
              {ticket.messages.map((message) => (
                <li
                  key={message.id}
                  className={cn(
                    "flex flex-col gap-2 rounded-xl border p-4",
                    message.internal ? "border-warning/40 bg-warning-soft" : message.authorType === "customer" ? "border-border bg-surface" : "border-transparent bg-accent-soft/60",
                  )}
                >
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-semibold text-foreground">{message.authorName ?? t(`ticket.author.${message.authorType}`)}</span>
                    <span className="text-muted-foreground">{t(`ticket.author.${message.authorType}`)}</span>
                    <time dateTime={message.createdAt.toISOString()} className="text-muted-foreground">
                      {dateTime.format(message.createdAt)}
                    </time>
                    {message.internal ? <ToneBadge tone="warning">{t("ticket.internalBadge")}</ToneBadge> : null}
                  </p>
                  <p className="text-sm whitespace-pre-line break-words text-foreground">{message.body}</p>
                  {message.attachments.length > 0 ? (
                    <ul className="flex flex-wrap gap-2 text-sm">
                      {message.attachments.map((attachment) => (
                        <li key={attachment.url}>
                          <a href={attachment.url} target="_blank" rel="noopener noreferrer nofollow" className="text-accent underline underline-offset-4">
                            {attachment.name}
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ol>
          </section>

          <section aria-labelledby="ticket-reply" className="flex flex-col gap-3">
            <h2 id="ticket-reply" className="text-base font-semibold text-foreground">
              {t("ticket.replyTitle")}
            </h2>
            {canWrite ? (
              <Card>
                <CardContent className="p-5">
                  <AdminIntlProvider namespaces={["service"]}>
                    <AdminReplyForm ticketId={ticket.id} closed={ticket.status === "closed"} />
                  </AdminIntlProvider>
                </CardContent>
              </Card>
            ) : (
              <Alert tone="info">{t("ticket.readOnly")}</Alert>
            )}
          </section>
        </div>

        <aside className="flex flex-col gap-6">
          <Card>
            <CardContent className="p-5">
              <DataList
                layout="stacked"
                items={[
                  { key: "email", label: t("ticket.email"), value: <span className="break-all">{ticket.email}</span> },
                  {
                    key: "customer",
                    label: t("ticket.customer"),
                    value: ticket.userId ? (
                      <Link href={SERVICE_ADMIN_ROUTES.customer(ticket.userId)} className="text-accent underline underline-offset-4">
                        {ticket.customerName ?? t("ticket.customerLink")}
                      </Link>
                    ) : (
                      t("ticket.guest")
                    ),
                  },
                  {
                    key: "order",
                    label: t("ticket.order"),
                    value:
                      ticket.orderId && ticket.orderNumber ? (
                        <Link href={SERVICE_ADMIN_ROUTES.order(ticket.orderId)} className="text-accent underline underline-offset-4">
                          {ticket.orderNumber}
                        </Link>
                      ) : (
                        t("ticket.noOrder")
                      ),
                  },
                  { key: "channel", label: t("ticket.channel"), value: t(`ticket.channels.${ticket.channel}`) },
                  { key: "locale", label: t("ticket.locale"), value: ticket.locale.toUpperCase() },
                  { key: "created", label: t("ticket.createdAt"), value: dateTime.format(ticket.createdAt) },
                  { key: "assigned", label: t("ticket.assign"), value: ticket.assignedName ?? t("ticket.nobody") },
                ]}
              />
            </CardContent>
          </Card>
          {canWrite ? (
            <Card>
              <CardContent className="flex flex-col gap-3 p-5">
                <h2 className="text-base font-semibold text-foreground">{t("ticket.manage")}</h2>
                <AdminIntlProvider namespaces={["service"]}>
                  <AdminTicketControls
                    ticketId={ticket.id}
                    status={ticket.status}
                    priority={ticket.priority}
                    assignedTo={ticket.assignedTo}
                    agents={agents.map((agent) => ({ value: agent.id, label: `${agent.name ?? agent.email} (${common(`roles.${agent.role}`)})` }))}
                    statusOptions={statusOptions}
                    priorityOptions={TICKET_PRIORITIES.map((value) => ({ value, label: common(`status.priority.${value}`) }))}
                  />
                </AdminIntlProvider>
              </CardContent>
            </Card>
          ) : null}
        </aside>
      </div>
    </>
  );
}
