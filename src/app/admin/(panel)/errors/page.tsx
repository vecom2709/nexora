import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { Bug } from "lucide-react";
import { CodeText, LinkTabs } from "@/components/admin/ops/page-parts";
import { buildHref, enumParam, pageParam, param, type RawSearchParams } from "@/components/admin/ops/search-params";
import { fmtDateTime, fmtNumber } from "@/components/admin/ops/system/format";
import { I18nActionButton } from "@/components/admin/ops/system/i18n-form";
import { OPS_ROUTES } from "@/components/admin/ops/system/routes";
import { adminUiLocale, pagePermission, paginationLabels } from "@/components/admin/ops/system/server-i18n";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Badge, Button, EmptyState, Field, Pagination, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, buttonVariants } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { can } from "@/lib/permissions";
import { pageCountOf } from "@/lib/ui/pagination";
import { listErrorSources, listErrors } from "@/server/ops";
import { reopenErrorAction, resolveAllErrorsAction, resolveErrorAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("ops");
  return { title: t("errors.title") };
}

const PAGE_SIZE = 25;
const STATUSES = ["open", "resolved", "all"] as const;
const LEVEL_TONE = { warning: "warning", error: "danger", fatal: "danger" } as const;

export default async function ErrorsPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const user = await pagePermission("system.read");
  const [t, common, locale, labels] = await Promise.all([getAdminTranslations("ops"), getAdminTranslations("common"), adminUiLocale(), paginationLabels()]);
  const params = await searchParams;
  const status = enumParam(params, "status", STATUSES) ?? "open";
  const sources = await listErrorSources();
  const source = param(params, "source");
  const knownSource = source && sources.some((s) => s.source === source) ? source : undefined;
  const page = pageParam(params);
  const result = await listErrors({ resolved: status === "all" ? undefined : status === "resolved", source: knownSource, page, pageSize: PAGE_SIZE });
  const canWrite = can(user.role, "system.write");
  const hasFilter = status !== "open" || knownSource !== undefined;
  const openTotal = sources.reduce((sum, s) => sum + s.open, 0);
  const query = { status: status === "open" ? undefined : status, source: knownSource };

  return (
    <AdminIntlProvider namespaces={["ops"]}>
      <AdminPageHeader title={t("errors.title")} description={t("errors.description")} />
      <LinkTabs
        label={t("errors.tabsLabel")}
        items={[
          { href: OPS_ROUTES.errors, label: t("errors.tab"), active: true, count: openTotal },
          { href: OPS_ROUTES.system, label: t("system.tab"), active: false },
        ]}
      />

      <Form action={OPS_ROUTES.errors} role="search" aria-label={t("errors.filterLabel")} className="mb-5 rounded-xl border border-border bg-surface p-4 shadow-xs">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t("errors.filterStatus")}>
            <Select name="status" defaultValue={status} options={STATUSES.map((value) => ({ value, label: t(`errors.status.${value}`) }))} />
          </Field>
          <Field label={t("errors.filterSource")}>
            <Select
              name="source"
              defaultValue={knownSource ?? ""}
              placeholder={common("values.all")}
              options={sources.map((s) => ({ value: s.source, label: t("errors.sourceOption", { source: s.source, open: s.open }) }))}
            />
          </Field>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" size="sm">
            {common("actions.filter")}
          </Button>
          {hasFilter ? (
            <Link href={OPS_ROUTES.errors} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              {common("actions.resetFilters")}
            </Link>
          ) : null}
        </div>
      </Form>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {common("pagination.results", { count: result.total })}
        </p>
        {canWrite && status === "open" && result.total > 0 ? (
          <I18nActionButton
            action={resolveAllErrorsAction}
            fields={{ source: knownSource ?? "" }}
            align="end"
            successTemplate={t("errors.resolvedAll")}
            confirm={{
              title: t("errors.resolveAllConfirmTitle"),
              description: t("errors.resolveAllConfirmText"),
              confirmLabel: t("errors.resolveAll"),
              cancelLabel: common("actions.cancel"),
              confirmVariant: "primary",
            }}
          >
            {knownSource ? t("errors.resolveAllSource", { source: knownSource }) : t("errors.resolveAll")}
          </I18nActionButton>
        ) : null}
      </div>

      {result.items.length === 0 ? (
        <EmptyState
          icon={<Bug />}
          title={hasFilter ? common("empty.filtered") : t("errors.emptyTitle")}
          description={hasFilter ? undefined : t("errors.emptyText")}
          action={
            hasFilter ? (
              <Link href={OPS_ROUTES.errors} className={buttonVariants({ variant: "outline", size: "sm" })}>
                {common("actions.resetFilters")}
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <Table label={t("errors.tableLabel")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("errors.colLevel")}</TableHead>
                <TableHead>{t("errors.colMessage")}</TableHead>
                <TableHead align="right">{t("errors.colCount")}</TableHead>
                <TableHead>{t("errors.colFirst")}</TableHead>
                <TableHead>{t("errors.colLast")}</TableHead>
                <TableHead>{t("errors.colStatus")}</TableHead>
                <TableHead align="right">
                  <span className="sr-only">{t("errors.colActions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <Badge tone={LEVEL_TONE[item.level]} dot>
                      {t(`errors.level.${item.level}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-xl min-w-72">
                    <div className="text-xs font-medium text-muted-foreground">{item.source}</div>
                    <div className="break-words text-foreground">{item.message.length > 300 ? `${item.message.slice(0, 299)}…` : item.message}</div>
                    {item.stack || item.context ? (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-sm font-medium underline underline-offset-4">{t("errors.details")}</summary>
                        <div className="mt-2 flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3">
                          {item.context ? (
                            <div>
                              <div className="text-xs font-semibold text-muted-foreground">{t("errors.context")}</div>
                              <CodeText>{JSON.stringify(item.context, null, 2)}</CodeText>
                            </div>
                          ) : null}
                          {item.stack ? (
                            <div>
                              <div className="text-xs font-semibold text-muted-foreground">{t("errors.stack")}</div>
                              <CodeText>{item.stack}</CodeText>
                            </div>
                          ) : null}
                          <div className="text-xs text-muted-foreground">
                            {t("errors.fingerprint")}: <span className="font-mono">{item.fingerprint.slice(0, 16)}</span>
                          </div>
                        </div>
                      </details>
                    ) : null}
                  </TableCell>
                  <TableCell align="right" className="tabular-nums">
                    {fmtNumber(item.count, locale)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{fmtDateTime(item.firstSeenAt, locale)}</TableCell>
                  <TableCell className="whitespace-nowrap">{fmtDateTime(item.lastSeenAt, locale)}</TableCell>
                  <TableCell>
                    {item.resolvedAt ? (
                      <Badge tone="success">{t("errors.resolvedAt", { date: fmtDateTime(item.resolvedAt, locale) })}</Badge>
                    ) : (
                      <Badge tone="warning">{t("errors.status.open")}</Badge>
                    )}
                  </TableCell>
                  <TableCell align="right">
                    {canWrite ? (
                      item.resolvedAt ? (
                        <I18nActionButton action={reopenErrorAction} fields={{ id: item.id }} align="end" variant="ghost" success={t("errors.reopened")}>
                          {t("errors.reopen")}
                        </I18nActionButton>
                      ) : (
                        <I18nActionButton action={resolveErrorAction} fields={{ id: item.id }} align="end" success={t("errors.resolved")}>
                          {t("errors.resolve")}
                        </I18nActionButton>
                      )
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pagination
            page={result.page}
            pageCount={pageCountOf(result.total, PAGE_SIZE)}
            hrefFor={(p) => buildHref(OPS_ROUTES.errors, { ...query, page: p })}
            labels={labels}
            className="mt-6"
          />
        </>
      )}
      <p className="mt-6 text-sm text-muted-foreground">{t("errors.privacyNote")}</p>
    </AdminIntlProvider>
  );
}
