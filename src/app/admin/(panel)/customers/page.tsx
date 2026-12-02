import type { Metadata } from "next";
import Link from "next/link";
import { Users } from "lucide-react";
import { AdminFilterBar, AdminPager, adminDate, adminMoney, ToneBadge } from "@/components/admin/service/parts";
import { firstValue, hrefWith, pageParam, SERVICE_ADMIN_ROUTES } from "@/components/admin/service/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermissionOrRedirect } from "@/server/auth";
import { adminListCustomers, countGuestOrders } from "@/server/service";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("customers");
  return { title: t("list.metaTitle") };
}

const PAGE_SIZE = 25;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Kundenliste (Rollen mit customers.read: Kundenservice, Administrator, Eigentuemer). */
export default async function AdminCustomersPage({ searchParams }: PageProps) {
  await requirePermissionOrRedirect("customers.read", { loginPath: ADMIN_ROUTES.login });
  const query = await searchParams;
  const search = firstValue(query.q).trim().slice(0, 200);
  const page = pageParam(query.page);
  const [t, locale, result, guestOrders] = await Promise.all([
    getAdminTranslations("customers"),
    getAdminLocale(),
    adminListCustomers({ search: search || undefined, page, pageSize: PAGE_SIZE }),
    countGuestOrders(),
  ]);
  const date = adminDate(locale);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));

  return (
    <>
      <AdminPageHeader title={t("list.title")} description={t("list.description")} />
      <AdminFilterBar action={SERVICE_ADMIN_ROUTES.customers} label={t("list.filterLabel")} submitLabel={t("list.filter")} resetLabel={t("list.reset")} hasFilters={search !== ""}>
        <Field label={t("list.search")} className="lg:min-w-72 lg:flex-1">
          <Input name="q" type="search" defaultValue={search} placeholder={t("list.searchPlaceholder")} maxLength={200} />
        </Field>
      </AdminFilterBar>

      {result.total === 0 ? (
        <EmptyState icon={<Users />} title={t("list.emptyTitle")} description={search ? t("list.emptyFiltered") : t("list.emptyText")} />
      ) : (
        <Table label={t("list.title")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("list.columns.customer")}</TableHead>
              <TableHead>{t("list.columns.since")}</TableHead>
              <TableHead align="right">{t("list.columns.orders")}</TableHead>
              <TableHead align="right">{t("list.columns.revenue")}</TableHead>
              <TableHead>{t("list.columns.lastOrder")}</TableHead>
              <TableHead align="right">{t("list.columns.tickets")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((customer) => (
              <TableRow key={customer.id}>
                <TableCell>
                  <Link href={SERVICE_ADMIN_ROUTES.customer(customer.id)} className="rounded-xs font-medium text-accent underline-offset-4 hover:underline">
                    {customer.name ?? customer.email}
                  </Link>
                  {customer.name ? <span className="block break-all text-muted-foreground">{customer.email}</span> : null}
                  {customer.emailVerified ? null : (
                    <span className="mt-1 block">
                      <ToneBadge tone="warning">{t("list.unverified")}</ToneBadge>
                    </span>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{date.format(customer.createdAt)}</TableCell>
                <TableCell align="right" className="tabular-nums">
                  {customer.orderCount}
                </TableCell>
                <TableCell align="right" className="whitespace-nowrap tabular-nums">
                  {adminMoney(customer.revenueCents, locale)}
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{customer.lastOrderAt ? date.format(customer.lastOrderAt) : t("list.none")}</TableCell>
                <TableCell align="right" className="tabular-nums">
                  {customer.openTickets}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <AdminPager
        page={result.page}
        total={result.total}
        pageSize={result.pageSize}
        hrefFor={(target) => hrefWith(SERVICE_ADMIN_ROUTES.customers, { q: search || undefined, page: target > 1 ? target : undefined })}
        labels={{ results: t("list.results", { count: result.total }), previous: t("list.previous"), next: t("list.next"), pageOf: t("list.pageOf", { page: result.page, pages }) }}
      />
      <p className="mt-6 text-xs text-muted-foreground">{t("list.revenueHint")}</p>
      {guestOrders > 0 ? <p className="mt-1 text-xs text-muted-foreground">{t("list.guestOrders", { count: guestOrders })}</p> : null}
    </>
  );
}
