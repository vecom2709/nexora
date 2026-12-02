import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ADMIN_RETURN_TONES, ADMIN_TICKET_TONES, adminDate, adminDateTime, adminMoney, ToneBadge } from "@/components/admin/service/parts";
import { SERVICE_ADMIN_ROUTES } from "@/components/admin/service/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { DataList, Stat } from "@/components/ui/data-display";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { can } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermissionOrRedirect } from "@/server/auth";
import { adminGetCustomer, isReturnStatus, isTicketStatus, isTicketType } from "@/server/service";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("customers");
  return { title: t("detail.metaTitle") };
}

type PageProps = { params: Promise<{ id: string }> };

const ORDER_STATUSES = ["pending_payment", "paid", "processing", "shipped", "delivered", "cancelled", "refunded", "partially_refunded"] as const;

/** Kundendetail: Stammdaten, Kennzahlen, Bestellungen, Anfragen, Retouren. */
export default async function AdminCustomerPage({ params }: PageProps) {
  const user = await requirePermissionOrRedirect("customers.read", { loginPath: ADMIN_ROUTES.login });
  const { id } = await params;
  const customer = await adminGetCustomer(id);
  if (!customer) notFound();
  const [t, common, locale] = await Promise.all([getAdminTranslations("customers"), getAdminTranslations("common"), getAdminLocale()]);
  const date = adminDate(locale);
  const dateTime = adminDateTime(locale);
  const money = (cents: number) => adminMoney(cents, locale);
  const canSeeTickets = can(user.role, "service.read");
  const canSeeOrders = can(user.role, "orders.read");
  const openTickets = customer.tickets.filter((ticket) => ticket.status === "open" || ticket.status === "waiting_customer" || ticket.status === "waiting_staff").length;
  const orderStatusLabel = (status: string) => ((ORDER_STATUSES as readonly string[]).includes(status) ? t(`detail.orderStatus.${status}`) : status);

  return (
    <>
      <AdminPageHeader title={customer.name ?? customer.email} description={customer.name ? customer.email : undefined} breadcrumbs={[{ label: t("detail.back"), href: SERVICE_ADMIN_ROUTES.customers }, { label: customer.email }]} />

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label={t("detail.kpis.revenue")} value={money(customer.revenueCents)} hint={t("detail.kpis.revenueHint")} />
        <Stat label={t("detail.kpis.paidOrders")} value={String(customer.paidOrderCount)} />
        <Stat label={t("detail.kpis.refunded")} value={money(customer.refundedCents)} />
        <Stat label={t("detail.kpis.openTickets")} value={String(openTickets)} />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[20rem_minmax(0,1fr)]">
        <Card className="self-start">
          <CardContent className="flex flex-col gap-3 p-5">
            <h2 className="text-base font-semibold text-foreground">{t("detail.profile")}</h2>
            <DataList
              layout="stacked"
              items={[
                { key: "email", label: t("detail.email"), value: <span className="break-all">{customer.email}</span> },
                { key: "name", label: t("detail.name"), value: customer.name ?? t("detail.noName") },
                { key: "since", label: t("detail.since"), value: date.format(customer.createdAt) },
                { key: "verified", label: t("detail.verified"), value: customer.emailVerifiedAt ? t("detail.verifiedAt", { date: date.format(customer.emailVerifiedAt) }) : t("detail.notVerified") },
                { key: "locale", label: t("detail.language"), value: customer.locale.toUpperCase() },
                { key: "preferred", label: t("detail.preferredLanguage"), value: customer.preferredLocale ? customer.preferredLocale.toUpperCase() : t("detail.notChosen") },
                { key: "marketing", label: t("detail.marketing"), value: customer.marketingConsentAt ? t("detail.marketingSince", { date: date.format(customer.marketingConsentAt) }) : t("detail.marketingNone") },
              ]}
            />
          </CardContent>
        </Card>

        <div className="flex min-w-0 flex-col gap-8">
          <section aria-labelledby="customer-orders" className="flex flex-col gap-3">
            <h2 id="customer-orders" className="text-base font-semibold text-foreground">
              {t("detail.orders")}
            </h2>
            {customer.orders.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("detail.ordersEmpty")}</p>
            ) : (
              <Table label={t("detail.orders")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("detail.columns.number")}</TableHead>
                    <TableHead>{t("detail.columns.date")}</TableHead>
                    <TableHead>{t("detail.columns.status")}</TableHead>
                    <TableHead align="right">{t("detail.columns.total")}</TableHead>
                    <TableHead align="right">{t("detail.columns.refunded")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {customer.orders.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell>
                        {canSeeOrders ? (
                          <Link href={SERVICE_ADMIN_ROUTES.order(order.id)} className="font-medium whitespace-nowrap text-accent underline-offset-4 hover:underline">
                            {order.number}
                          </Link>
                        ) : (
                          order.number
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{date.format(order.createdAt)}</TableCell>
                      <TableCell>{orderStatusLabel(order.status)}</TableCell>
                      <TableCell align="right" className="tabular-nums">
                        {money(order.totalCents)}
                      </TableCell>
                      <TableCell align="right" className="tabular-nums">
                        {order.refundedCents > 0 ? money(order.refundedCents) : "–"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>

          <section aria-labelledby="customer-tickets" className="flex flex-col gap-3">
            <h2 id="customer-tickets" className="text-base font-semibold text-foreground">
              {t("detail.tickets")}
            </h2>
            {customer.tickets.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("detail.ticketsEmpty")}</p>
            ) : (
              <Table label={t("detail.tickets")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("detail.columns.number")}</TableHead>
                    <TableHead>{t("detail.columns.subject")}</TableHead>
                    <TableHead>{t("detail.columns.type")}</TableHead>
                    <TableHead>{t("detail.columns.status")}</TableHead>
                    <TableHead>{t("detail.columns.lastActivity")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {customer.tickets.map((ticket) => (
                    <TableRow key={ticket.id}>
                      <TableCell>
                        {canSeeTickets ? (
                          <Link href={SERVICE_ADMIN_ROUTES.ticket(ticket.id)} className="font-medium whitespace-nowrap text-accent underline-offset-4 hover:underline">
                            {ticket.number}
                          </Link>
                        ) : (
                          ticket.number
                        )}
                      </TableCell>
                      <TableCell>{ticket.subject}</TableCell>
                      <TableCell>{isTicketType(ticket.type) ? common(`status.ticketType.${ticket.type}`) : ticket.type}</TableCell>
                      <TableCell>{isTicketStatus(ticket.status) ? <ToneBadge tone={ADMIN_TICKET_TONES[ticket.status]}>{common(`status.ticket.${ticket.status}`)}</ToneBadge> : ticket.status}</TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{ticket.lastMessageAt ? dateTime.format(ticket.lastMessageAt) : "–"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>

          <section aria-labelledby="customer-returns" className="flex flex-col gap-3">
            <h2 id="customer-returns" className="text-base font-semibold text-foreground">
              {t("detail.returns")}
            </h2>
            {customer.returns.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("detail.returnsEmpty")}</p>
            ) : (
              <Table label={t("detail.returns")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("detail.columns.number")}</TableHead>
                    <TableHead>{t("detail.columns.order")}</TableHead>
                    <TableHead>{t("detail.columns.status")}</TableHead>
                    <TableHead>{t("detail.columns.date")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {customer.returns.map((request) => (
                    <TableRow key={request.id}>
                      <TableCell>
                        {canSeeTickets ? (
                          <Link href={SERVICE_ADMIN_ROUTES.returnDetail(request.id)} className="font-medium whitespace-nowrap text-accent underline-offset-4 hover:underline">
                            {request.number}
                          </Link>
                        ) : (
                          request.number
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{request.orderNumber}</TableCell>
                      <TableCell>{isReturnStatus(request.status) ? <ToneBadge tone={ADMIN_RETURN_TONES[request.status]}>{common(`status.return.${request.status}`)}</ToneBadge> : request.status}</TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{date.format(request.createdAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
