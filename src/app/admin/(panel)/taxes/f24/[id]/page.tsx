import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { todayIso } from "@/components/admin/finance/format";
import { dateTimeIn, dayIn, moneyIn } from "@/components/admin/finance/i18n-format";
import { Section } from "@/components/admin/finance/parts";
import { ApproveF24Form, MarkF24PaidForm } from "@/components/admin/finance/tax-forms";
import { F24_TONES, TAX_PATHS, TaxDisclaimer, TaxTabs, noteText } from "@/components/admin/finance/tax-parts";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { getF24Draft } from "@/server/tax-center";
import { approveF24Action, markF24PaidAction } from "../../actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("taxes");
  return { title: t("f24.metaTitle") };
}
export const dynamic = "force-dynamic";

export default async function F24DetailPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await pageAccess("tax.read");
  if (!access.ok) return <NoAccess />;
  const { id } = await params;
  const draft = await getF24Draft(id);
  if (!draft) notFound();
  const [t, common, lang] = await Promise.all([getAdminTranslations("taxes"), getAdminTranslations("common"), getAdminLocale()]);
  const notes = (draft.notes ?? "").split("\n").filter((n) => n.trim().length > 0);
  const isOwner = access.user.role === "owner";
  const canPrepare = access.can("tax.prepare");

  return (
    <AdminIntlProvider namespaces={["taxes", "finance"]}>
      <AdminPageHeader
        title={t("f24.detailTitle", { period: draft.period })}
        description={t("f24.description")}
        breadcrumbs={[{ label: t("nav.f24"), href: TAX_PATHS.f24 }, { label: draft.period }]}
        actions={
          <Link href={TAX_PATHS.f24} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            {t("f24.back")}
          </Link>
        }
      />
      <TaxTabs active="f24" />
      <TaxDisclaimer />

      <div className="flex flex-col gap-8">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Badge tone={F24_TONES[draft.status] ?? "neutral"}>{common(`status.f24.${draft.status}`)}</Badge>
          <Badge tone="info">{t("estimate")}</Badge>
          {draft.dueDate ? (
            <span>
              {t("f24.columns.due")}: {dayIn(draft.dueDate, lang)}
            </span>
          ) : null}
          {draft.approvedAt ? <span>{t("f24.approvedAt", { date: dateTimeIn(draft.approvedAt, lang) })}</span> : null}
          {draft.paidAt ? <span>{t("f24.paidAtLabel", { date: dateTimeIn(draft.paidAt, lang) })}</span> : null}
        </div>

        <Section title={t("f24.linesTitle")}>
          <div className="overflow-x-auto">
            <Table label={t("f24.linesTitle")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("f24.line.section")}</TableHead>
                  <TableHead>{t("f24.line.taxCode")}</TableHead>
                  <TableHead>{t("f24.line.installment")}</TableHead>
                  <TableHead>{t("f24.line.referenceYear")}</TableHead>
                  <TableHead>{t("f24.line.description")}</TableHead>
                  <TableHead align="right">{t("f24.line.debit")}</TableHead>
                  <TableHead align="right">{t("f24.line.credit")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {draft.lines.map((line, index) => (
                  <TableRow key={`${line.taxCode}-${line.referenceYear}-${index}`}>
                    <TableCell>{t(`f24.sections.${line.section}`)}</TableCell>
                    <TableCell className="font-mono">{line.taxCode}</TableCell>
                    <TableCell>{line.installment ?? "–"}</TableCell>
                    <TableCell className="tabular-nums">{line.referenceYear}</TableCell>
                    <TableCell>{line.description && t.has(`f24.lineText.${line.description}`) ? t(`f24.lineText.${line.description}`) : (line.description ?? "–")}</TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {moneyIn(line.debitCents, lang)}
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {moneyIn(line.creditCents, lang)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableHead scope="row" colSpan={5}>
                    {t("f24.total")}
                  </TableHead>
                  <TableCell align="right" colSpan={2} className="font-semibold tabular-nums">
                    {moneyIn(draft.totalCents, lang)}
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        </Section>

        {notes.length > 0 ? (
          <Section title={t("f24.notesTitle")}>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
              {notes.map((n) => (
                <li key={n}>{noteText(t, "f24.noteText", n)}</li>
              ))}
            </ul>
          </Section>
        ) : null}

        {draft.status === "draft" ? (
          <Section title={t("f24.approveTitle")}>
            {isOwner ? <ApproveF24Form action={approveF24Action} draftId={draft.id} /> : <p className="text-sm text-muted-foreground">{t("f24.ownerOnly")}</p>}
          </Section>
        ) : null}

        {draft.status === "approved_by_owner" && canPrepare ? (
          <Section title={t("f24.paidTitle")} description={t("f24.paidText")}>
            <div className="rounded-xl border border-border bg-surface p-5 shadow-xs">
              <MarkF24PaidForm action={markF24PaidAction} draftId={draft.id} today={todayIso()} />
            </div>
          </Section>
        ) : null}
      </div>
    </AdminIntlProvider>
  );
}
