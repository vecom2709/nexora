import type { Metadata } from "next";
import Link from "next/link";
import { FileText } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { todayIso } from "@/components/admin/finance/format";
import { dayIn, moneyIn } from "@/components/admin/finance/i18n-format";
import { Section } from "@/components/admin/finance/parts";
import { PrepareF24Form } from "@/components/admin/finance/tax-forms";
import { F24_TONES, TAX_PATHS, TaxDisclaimer, TaxTabs } from "@/components/admin/finance/tax-parts";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { listF24Drafts } from "@/server/tax-center";
import { prepareF24Action } from "../actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("taxes");
  return { title: t("f24.metaTitle") };
}
export const dynamic = "force-dynamic";

export default async function F24ListPage() {
  const access = await pageAccess("tax.read");
  if (!access.ok) return <NoAccess />;
  const [t, common, lang, drafts] = await Promise.all([getAdminTranslations("taxes"), getAdminTranslations("common"), getAdminLocale(), listF24Drafts()]);
  const canPrepare = access.can("tax.prepare");

  return (
    <AdminIntlProvider namespaces={["taxes", "finance"]}>
      <AdminPageHeader title={t("f24.title")} description={t("f24.description")} />
      <TaxTabs active="f24" />
      <TaxDisclaimer />

      <div className="flex flex-col gap-8">
        {canPrepare ? (
          <Section title={t("f24.prepareTitle")}>
            <div className="rounded-xl border border-border bg-surface p-5 shadow-xs">
              <PrepareF24Form action={prepareF24Action} defaultPeriod={todayIso().slice(0, 7)} detailBase={TAX_PATHS.f24} />
            </div>
          </Section>
        ) : (
          <p className="text-sm text-muted-foreground">{t("readOnly")}</p>
        )}

        <Section title={t("f24.list")}>
          {drafts.length === 0 ? (
            <EmptyState icon={<FileText />} title={t("f24.empty")} />
          ) : (
            <Table label={t("f24.list")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("f24.columns.period")}</TableHead>
                  <TableHead>{t("f24.columns.due")}</TableHead>
                  <TableHead>{t("f24.columns.status")}</TableHead>
                  <TableHead align="right">{t("f24.columns.lines")}</TableHead>
                  <TableHead align="right">{t("f24.columns.total")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {drafts.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell>
                      <Link href={`${TAX_PATHS.f24}/${d.id}`} className="rounded-xs font-medium text-accent underline-offset-4 hover:underline">
                        {d.period}
                      </Link>
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{d.dueDate ? dayIn(d.dueDate, lang) : "–"}</TableCell>
                    <TableCell>
                      <Badge tone={F24_TONES[d.status] ?? "neutral"}>{common(`status.f24.${d.status}`)}</Badge>
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {d.lines.length}
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {moneyIn(d.totalCents, lang)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      </div>
    </AdminIntlProvider>
  );
}
