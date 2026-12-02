import type { Metadata } from "next";
import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { LockPeriodForm, UnlockPeriodForm } from "@/components/admin/finance/finance-forms";
import { FINANCE_PATHS, FinanceTabs } from "@/components/admin/finance/finance-tabs";
import { currentYear, queryString } from "@/components/admin/finance/format";
import { dateTimeIn, monthNameIn } from "@/components/admin/finance/i18n-format";
import { yearParam, type SearchParams } from "@/components/admin/finance/params";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { listAccountingPeriods } from "@/server/accounting";
import { lockPeriodAction, unlockPeriodAction } from "../actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("finance");
  return { title: t("periods.metaTitle") };
}
export const dynamic = "force-dynamic";

const BASE = FINANCE_PATHS.periods;

export default async function PeriodsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await pageAccess("finance.read");
  if (!access.ok) return <NoAccess />;
  const [t, lang] = await Promise.all([getAdminTranslations("finance"), getAdminLocale()]);
  const year = yearParam(await searchParams, currentYear());
  const periods = await listAccountingPeriods(year);
  const canWrite = access.can("finance.write");
  const isOwner = access.user.role === "owner";

  return (
    <AdminIntlProvider namespaces={["finance"]}>
      <AdminPageHeader title={t("periods.title")} description={t("periods.description")} />
      <FinanceTabs active="periods" can={access.can} />

      <nav aria-label={t("periods.year")} className="mb-4 flex flex-wrap items-center gap-2">
        {[year - 1, year, year + 1].map((y) => (
          <Link
            key={y}
            href={`${BASE}${queryString({ year: y })}`}
            aria-current={y === year ? "true" : undefined}
            className={buttonVariants({ variant: y === year ? "secondary" : "outline", size: "sm" })}
          >
            {y}
          </Link>
        ))}
      </nav>
      {!canWrite ? <p className="mb-4 text-sm text-muted-foreground">{t("readOnly")}</p> : null}
      {canWrite && !isOwner ? (
        <Alert tone="info" className="mb-4">
          {t("periods.unlock.ownerOnly")}
        </Alert>
      ) : null}

      <div className="overflow-x-auto">
        <Table label={t("periods.tableLabel", { year })}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("periods.month")}</TableHead>
              <TableHead>{t("periods.status")}</TableHead>
              <TableHead>{t("periods.lockedAt")}</TableHead>
              <TableHead>{t("periods.note")}</TableHead>
              {canWrite ? <TableHead>{t("periods.actions")}</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {periods.map((p) => {
              const label = `${monthNameIn(p.month, lang)} ${p.year}`;
              return (
                <TableRow key={p.period}>
                  <TableHead scope="row" className="whitespace-nowrap normal-case">
                    {label}
                  </TableHead>
                  <TableCell>{p.locked ? <Badge tone="warning">{t("periods.locked")}</Badge> : <Badge tone="success">{t("periods.open")}</Badge>}</TableCell>
                  <TableCell className="whitespace-nowrap">{p.lockedAt ? dateTimeIn(p.lockedAt, lang) : "–"}</TableCell>
                  <TableCell className="max-w-xs break-words">{p.note ?? "–"}</TableCell>
                  {canWrite ? (
                    <TableCell>
                      {p.locked ? (
                        isOwner ? (
                          <UnlockPeriodForm action={unlockPeriodAction} year={p.year} month={p.month} />
                        ) : (
                          <span className="text-xs text-muted-foreground">{t("periods.unlock.ownerOnly")}</span>
                        )
                      ) : (
                        <LockPeriodForm action={lockPeriodAction} year={p.year} month={p.month} periodLabel={label} />
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </AdminIntlProvider>
  );
}
