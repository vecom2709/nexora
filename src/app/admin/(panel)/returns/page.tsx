import type { Metadata } from "next";
import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { AdminFilterBar, AdminPager, ADMIN_RETURN_TONES, adminDateTime, ToneBadge } from "@/components/admin/service/parts";
import { firstValue, hrefWith, pageParam, SERVICE_ADMIN_ROUTES } from "@/components/admin/service/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermissionOrRedirect } from "@/server/auth";
import { adminListReturnRequestsExtended, isReturnStatus, RETURN_KINDS, RETURN_STATUSES } from "@/server/service";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("service");
  return { title: t("returns.metaTitle") };
}

const PAGE_SIZE = 25;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Retourenverwaltung: Liste mit Filtern nach Status, Art und Suche. */
export default async function AdminReturnsPage({ searchParams }: PageProps) {
  await requirePermissionOrRedirect("service.read", { loginPath: ADMIN_ROUTES.login });
  const query = await searchParams;
  const statusRaw = firstValue(query.status);
  const status = isReturnStatus(statusRaw) ? statusRaw : "";
  const kindRaw = firstValue(query.kind);
  const kind = kindRaw === "return" || kindRaw === "complaint" ? kindRaw : "";
  const search = firstValue(query.q).trim().slice(0, 200);
  const page = pageParam(query.page);

  const [t, common, locale, result] = await Promise.all([
    getAdminTranslations("service"),
    getAdminTranslations("common"),
    getAdminLocale(),
    adminListReturnRequestsExtended({ status: status || undefined, kind: kind || undefined, search: search || undefined, page, pageSize: PAGE_SIZE }),
  ]);
  const filters = { status: status || undefined, kind: kind || undefined, q: search || undefined };
  const hasFilters = Object.values(filters).some(Boolean);
  const dateTime = adminDateTime(locale);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));

  return (
    <>
      <AdminPageHeader title={t("returns.title")} description={t("returns.description")} />
      <AdminFilterBar action={SERVICE_ADMIN_ROUTES.returns} label={t("returns.filterLabel")} submitLabel={t("inbox.filter")} resetLabel={t("inbox.reset")} hasFilters={hasFilters}>
        <Field label={t("returns.search")} className="lg:min-w-64 lg:flex-1">
          <Input name="q" type="search" defaultValue={search} placeholder={t("returns.searchPlaceholder")} maxLength={200} />
        </Field>
        <Field label={t("returns.status")} className="lg:w-52">
          <Select name="status" defaultValue={status} options={[{ value: "", label: t("returns.allStatuses") }, ...RETURN_STATUSES.map((value) => ({ value, label: common(`status.return.${value}`) }))]} />
        </Field>
        <Field label={t("returns.kind")} className="lg:w-48">
          <Select name="kind" defaultValue={kind} options={[{ value: "", label: t("returns.allKinds") }, ...RETURN_KINDS.map((value) => ({ value, label: t(`returns.kinds.${value}`) }))]} />
        </Field>
      </AdminFilterBar>

      {result.total === 0 ? (
        <EmptyState icon={<RotateCcw />} title={t("returns.emptyTitle")} description={hasFilters ? t("returns.emptyFiltered") : t("returns.emptyText")} />
      ) : (
        <Table label={t("returns.title")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("returns.columns.number")}</TableHead>
              <TableHead>{t("returns.columns.order")}</TableHead>
              <TableHead>{t("returns.columns.customer")}</TableHead>
              <TableHead>{t("returns.columns.kind")}</TableHead>
              <TableHead>{t("returns.columns.status")}</TableHead>
              <TableHead>{t("returns.columns.items")}</TableHead>
              <TableHead>{t("returns.columns.createdAt")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((request) => (
              <TableRow key={request.id}>
                <TableCell>
                  <Link href={SERVICE_ADMIN_ROUTES.returnDetail(request.id)} className="rounded-xs font-medium whitespace-nowrap text-accent underline-offset-4 hover:underline">
                    {request.number}
                  </Link>
                </TableCell>
                <TableCell className="whitespace-nowrap">{request.orderNumber}</TableCell>
                <TableCell className="break-all">{request.email}</TableCell>
                <TableCell>{t(`returns.kinds.${request.kind}`)}</TableCell>
                <TableCell>
                  <ToneBadge tone={ADMIN_RETURN_TONES[request.status]}>{common(`status.return.${request.status}`)}</ToneBadge>
                </TableCell>
                <TableCell className="text-muted-foreground">{request.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{dateTime.format(request.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <AdminPager
        page={result.page}
        total={result.total}
        pageSize={result.pageSize}
        hrefFor={(target) => hrefWith(SERVICE_ADMIN_ROUTES.returns, { ...filters, page: target > 1 ? target : undefined })}
        labels={{ results: common("pagination.results", { count: result.total }), previous: t("inbox.previous"), next: t("inbox.next"), pageOf: t("inbox.pageOf", { page: result.page, pages }) }}
      />
    </>
  );
}
