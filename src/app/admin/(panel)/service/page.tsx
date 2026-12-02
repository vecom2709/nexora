import type { Metadata } from "next";
import Link from "next/link";
import { Inbox } from "lucide-react";
import { AdminFilterBar, AdminPager, ADMIN_PRIORITY_TONES, ADMIN_TICKET_TONES, adminDateTime, ToneBadge } from "@/components/admin/service/parts";
import { firstValue, hrefWith, pageParam, SERVICE_ADMIN_ROUTES } from "@/components/admin/service/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermissionOrRedirect } from "@/server/auth";
import { adminListTicketsExtended, isTicketStatus, isTicketType, serviceEmailAvailable, TICKET_STATUSES, TICKET_TYPES, ticketStatusCounts } from "@/server/service";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("service");
  return { title: t("inbox.metaTitle") };
}

const PAGE_SIZE = 25;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Posteingang des Kundenservice: Filter (Status, Thema, Zuweisung, Suche), Prioritaet zuerst. */
export default async function ServiceInboxPage({ searchParams }: PageProps) {
  const user = await requirePermissionOrRedirect("service.read", { loginPath: ADMIN_ROUTES.login });
  const query = await searchParams;
  const statusRaw = firstValue(query.status);
  const status = statusRaw === "all" ? "all" : isTicketStatus(statusRaw) ? statusRaw : "";
  const typeRaw = firstValue(query.type);
  const type = isTicketType(typeRaw) ? typeRaw : "";
  const assignedRaw = firstValue(query.assigned);
  const assigned = assignedRaw === "me" || assignedRaw === "none" ? assignedRaw : "";
  const search = firstValue(query.q).trim().slice(0, 200);
  const page = pageParam(query.page);

  const [t, common, locale, result, counts] = await Promise.all([
    getAdminTranslations("service"),
    getAdminTranslations("common"),
    getAdminLocale(),
    adminListTicketsExtended({
      status: status && status !== "all" ? status : undefined,
      activeOnly: status === "",
      type: type || undefined,
      assignedTo: assigned === "me" ? user.id : assigned === "none" ? "none" : undefined,
      search: search || undefined,
      page,
      pageSize: PAGE_SIZE,
    }),
    ticketStatusCounts(),
  ]);
  const filters = { status: status || undefined, type: type || undefined, assigned: assigned || undefined, q: search || undefined };
  const hasFilters = Object.values(filters).some(Boolean);
  const dateTime = adminDateTime(locale);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const mailReady = serviceEmailAvailable();

  return (
    <>
      <AdminPageHeader
        title={t("inbox.title")}
        description={t("inbox.description")}
        actions={
          <>
            <Link href={SERVICE_ADMIN_ROUTES.returns} className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("inbox.returnsLink")}
            </Link>
            <Link href={SERVICE_ADMIN_ROUTES.faq} className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("inbox.faqLink")}
            </Link>
          </>
        }
      />

      <p className="mb-4 text-sm text-muted-foreground">{t("inbox.counts", { open: counts.open, waiting: counts.waiting_staff, customer: counts.waiting_customer })}</p>

      <AdminFilterBar action={SERVICE_ADMIN_ROUTES.inbox} label={t("inbox.filterLabel")} submitLabel={t("inbox.filter")} resetLabel={t("inbox.reset")} hasFilters={hasFilters}>
        <Field label={t("inbox.search")} className="lg:min-w-64 lg:flex-1">
          <Input name="q" type="search" defaultValue={search} placeholder={t("inbox.searchPlaceholder")} maxLength={200} />
        </Field>
        <Field label={t("inbox.status")} className="lg:w-56">
          <Select
            name="status"
            defaultValue={status}
            options={[{ value: "", label: t("inbox.activeOnly") }, { value: "all", label: t("inbox.everything") }, ...TICKET_STATUSES.map((value) => ({ value, label: common(`status.ticket.${value}`) }))]}
          />
        </Field>
        <Field label={t("inbox.type")} className="lg:w-48">
          <Select name="type" defaultValue={type} options={[{ value: "", label: t("inbox.allTypes") }, ...TICKET_TYPES.map((value) => ({ value, label: common(`status.ticketType.${value}`) }))]} />
        </Field>
        <Field label={t("inbox.assignee")} className="lg:w-48">
          <Select
            name="assigned"
            defaultValue={assigned}
            options={[
              { value: "", label: t("inbox.anyone") },
              { value: "me", label: t("inbox.me") },
              { value: "none", label: t("inbox.unassigned") },
            ]}
          />
        </Field>
      </AdminFilterBar>

      {result.total === 0 ? (
        <EmptyState icon={<Inbox />} title={t("inbox.emptyTitle")} description={hasFilters ? t("inbox.emptyFiltered") : t("inbox.emptyText")} />
      ) : (
        <Table label={t("inbox.title")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("inbox.columns.number")}</TableHead>
              <TableHead>{t("inbox.columns.subject")}</TableHead>
              <TableHead>{t("inbox.columns.customer")}</TableHead>
              <TableHead>{t("inbox.columns.status")}</TableHead>
              <TableHead>{t("inbox.columns.priority")}</TableHead>
              <TableHead>{t("inbox.columns.assignee")}</TableHead>
              <TableHead>{t("inbox.columns.lastActivity")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((ticket) => (
              <TableRow key={ticket.id}>
                <TableCell>
                  <Link href={SERVICE_ADMIN_ROUTES.ticket(ticket.id)} className="rounded-xs font-medium whitespace-nowrap text-accent underline-offset-4 hover:underline">
                    {ticket.number}
                  </Link>
                </TableCell>
                <TableCell>
                  <span className="block font-medium text-foreground">{ticket.subject}</span>
                  <span className="block text-muted-foreground">
                    {common(`status.ticketType.${ticket.type}`)} · {t(`ticket.channels.${ticket.channel}`)}
                    {ticket.orderNumber ? ` · ${ticket.orderNumber}` : ""}
                  </span>
                </TableCell>
                <TableCell>
                  <span className="block">{ticket.email}</span>
                  {ticket.userId ? null : <span className="block text-muted-foreground">{t("inbox.guest")}</span>}
                </TableCell>
                <TableCell>
                  <ToneBadge tone={ADMIN_TICKET_TONES[ticket.status]}>{common(`status.ticket.${ticket.status}`)}</ToneBadge>
                </TableCell>
                <TableCell>
                  <ToneBadge tone={ADMIN_PRIORITY_TONES[ticket.priority]}>{common(`status.priority.${ticket.priority}`)}</ToneBadge>
                </TableCell>
                <TableCell className="text-muted-foreground">{ticket.assignedName ?? "–"}</TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{dateTime.format(ticket.lastMessageAt ?? ticket.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <AdminPager
        page={result.page}
        total={result.total}
        pageSize={result.pageSize}
        hrefFor={(target) => hrefWith(SERVICE_ADMIN_ROUTES.inbox, { ...filters, page: target > 1 ? target : undefined })}
        labels={{ results: t("inbox.results", { count: result.total }), previous: t("inbox.previous"), next: t("inbox.next"), pageOf: t("inbox.pageOf", { page: result.page, pages }) }}
      />

      <Card className="mt-8">
        <CardContent className="flex flex-col gap-3 p-5">
          <h2 className="text-base font-semibold text-foreground">{t("channels.title")}</h2>
          <ul className="flex flex-col gap-3 text-sm">
            <li className="flex flex-wrap items-center justify-between gap-2">
              <span>{t("channels.web")}</span>
              <ToneBadge tone="success">{t("channels.active")}</ToneBadge>
            </li>
            <li className="flex flex-wrap items-center justify-between gap-2">
              <span>{t("channels.chat")}</span>
              <ToneBadge tone="success">{t("channels.active")}</ToneBadge>
            </li>
            <li className="flex flex-col gap-1">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span>{t("channels.mail")}</span>
                <ToneBadge tone={mailReady ? "success" : "warning"}>{mailReady ? t("channels.mailActive") : common("status.notConfigured")}</ToneBadge>
              </span>
              {mailReady ? null : <span className="text-muted-foreground">{t("channels.mailMissing")}</span>}
            </li>
            <li className="flex flex-col gap-1">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span>{t("channels.email")}</span>
                <ToneBadge tone="neutral">{t("channels.notConnected")}</ToneBadge>
              </span>
              <span className="text-muted-foreground">{t("channels.emailHint")}</span>
            </li>
            <li className="flex flex-col gap-1">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span>{t("channels.whatsapp")}</span>
                <ToneBadge tone="neutral">{t("channels.notConnected")}</ToneBadge>
              </span>
              <span className="text-muted-foreground">{t("channels.whatsappHint")}</span>
            </li>
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
