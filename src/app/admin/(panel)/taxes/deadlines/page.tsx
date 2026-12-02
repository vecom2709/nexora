import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { currentYear, queryString, todayIso } from "@/components/admin/finance/format";
import { dayIn, moneyIn } from "@/components/admin/finance/i18n-format";
import { enumParam, yearParam, type SearchParams } from "@/components/admin/finance/params";
import { DeadlineStatusForm, GenerateDeadlinesForm } from "@/components/admin/finance/tax-forms";
import { DEADLINE_TONES, TAX_PATHS, TaxDisclaimer, TaxTabs } from "@/components/admin/finance/tax-parts";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { listDeadlines } from "@/server/tax-center";
import { generateDeadlinesAction, updateDeadlineAction } from "../actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("taxes");
  return { title: t("deadlines.metaTitle") };
}
export const dynamic = "force-dynamic";

const STATUSES = ["open", "prepared", "paid", "skipped"] as const;
const BASE = TAX_PATHS.deadlines;

export default async function TaxDeadlinesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await pageAccess("tax.read");
  if (!access.ok) return <NoAccess />;
  const [t, common, lang] = await Promise.all([getAdminTranslations("taxes"), getAdminTranslations("common"), getAdminLocale()]);
  const params = await searchParams;
  const year = yearParam(params, currentYear());
  const status = enumParam(params, "status", STATUSES);
  const deadlines = await listDeadlines({ from: `${year}-01-01`, to: `${year}-12-31`, status });
  const today = todayIso();
  const canPrepare = access.can("tax.prepare");

  return (
    <AdminIntlProvider namespaces={["taxes", "finance"]}>
      <AdminPageHeader title={t("deadlines.title")} description={t("deadlines.description")} />
      <TaxTabs active="deadlines" />
      <TaxDisclaimer />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={t("deadlines.year")} className="flex flex-wrap gap-2">
          {[year - 1, year, year + 1].map((y) => (
            <Link
              key={y}
              href={`${BASE}${queryString({ year: y, status })}`}
              aria-current={y === year ? "true" : undefined}
              className={buttonVariants({ variant: y === year ? "secondary" : "outline", size: "sm" })}
            >
              {y}
            </Link>
          ))}
        </nav>
        <nav aria-label={t("deadlines.status")} className="flex flex-wrap gap-2">
          <Link href={`${BASE}${queryString({ year })}`} aria-current={!status ? "true" : undefined} className={buttonVariants({ variant: !status ? "secondary" : "ghost", size: "sm" })}>
            {t("deadlines.allStatuses")}
          </Link>
          {STATUSES.map((s) => (
            <Link
              key={s}
              href={`${BASE}${queryString({ year, status: s })}`}
              aria-current={status === s ? "true" : undefined}
              className={buttonVariants({ variant: status === s ? "secondary" : "ghost", size: "sm" })}
            >
              {common(`status.taxDeadline.${s}`)}
            </Link>
          ))}
        </nav>
      </div>
      {canPrepare ? (
        <div className="mb-4">
          <GenerateDeadlinesForm action={generateDeadlinesAction} year={year} />
        </div>
      ) : (
        <p className="mb-4 text-sm text-muted-foreground">{t("readOnly")}</p>
      )}

      {deadlines.length === 0 ? (
        <EmptyState icon={<CalendarClock />} title={t("deadlines.empty")} />
      ) : (
        <div className="overflow-x-auto">
          <Table label={t("deadlines.title")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("deadlines.columns.due")}</TableHead>
                <TableHead>{t("deadlines.columns.title")}</TableHead>
                <TableHead>{t("deadlines.columns.status")}</TableHead>
                <TableHead align="right">{t("deadlines.columns.amount")}</TableHead>
                {canPrepare ? <TableHead>{t("deadlines.columns.actions")}</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {deadlines.map((d) => {
                const overdue = d.status === "open" && d.dueDate < today;
                return (
                  <TableRow key={d.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {dayIn(d.dueDate, lang)}
                      {overdue ? (
                        <Badge tone="danger" className="ml-2">
                          {t("deadlines.overdue")}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="max-w-xl">
                      <span className="block font-medium">{t.has(`kinds.${d.kind}`) ? t(`kinds.${d.kind}`) : d.kind}</span>
                      <span className="block text-sm">{d.title}</span>
                      {d.description ? (
                        <details className="mt-1 text-xs text-muted-foreground">
                          <summary className="cursor-pointer">{t("deadlines.basis")}</summary>
                          <p className="mt-1 break-words">{d.description}</p>
                        </details>
                      ) : null}
                      {d.notes ? <p className="mt-1 text-xs text-muted-foreground">{d.notes}</p> : null}
                    </TableCell>
                    <TableCell>
                      <Badge tone={DEADLINE_TONES[d.status] ?? "neutral"}>{common(`status.taxDeadline.${d.status}`)}</Badge>
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {d.amountEstimateCents === null ? <span className="text-muted-foreground">{t("unknown")}</span> : moneyIn(d.amountEstimateCents, lang)}
                    </TableCell>
                    {canPrepare ? (
                      <TableCell>
                        <DeadlineStatusForm action={updateDeadlineAction} id={d.id} status={d.status} notes={d.notes} />
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </AdminIntlProvider>
  );
}
