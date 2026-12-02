import type { Metadata } from "next";
import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { todayIso } from "@/components/admin/finance/format";
import { dayIn, moneyIn } from "@/components/admin/finance/i18n-format";
import { Section } from "@/components/admin/finance/parts";
import { DEADLINE_TONES, EstimateCard, F24_TONES, TAX_PATHS, TaxDisclaimer, TaxTabs } from "@/components/admin/finance/tax-parts";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { getSettings } from "@/server/settings";
import { estimateInps, estimateTaxReserve, listDeadlines, listF24Drafts } from "@/server/tax-center";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("taxes");
  return { title: t("overview.metaTitle") };
}
export const dynamic = "force-dynamic";

function addDays(iso: string, days: number): string {
  return new Date(new Date(`${iso}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

export default async function TaxCenterPage() {
  const access = await pageAccess("tax.read");
  if (!access.ok) return <NoAccess />;
  const [t, common, finance, lang, settings] = await Promise.all([
    getAdminTranslations("taxes"),
    getAdminTranslations("common"),
    getAdminTranslations("finance"),
    getAdminLocale(),
    getSettings(),
  ]);
  const today = todayIso();
  const year = Number(today.slice(0, 4));
  const [upcoming, inps, reserve, inpsPrev, reservePrev, drafts] = await Promise.all([
    listDeadlines({ from: today, to: addDays(today, 90), status: "open" }),
    estimateInps(year),
    estimateTaxReserve(year),
    estimateInps(year - 1),
    estimateTaxReserve(year - 1),
    listF24Drafts(),
  ]);
  const regime = finance(`regime.${settings.tax.regime}`);

  return (
    <>
      <AdminPageHeader title={t("overview.title")} description={t("overview.description", { regime })} />
      <TaxTabs active="overview" />
      <TaxDisclaimer />
      {!access.can("tax.prepare") ? <p className="mb-4 text-sm text-muted-foreground">{t("readOnly")}</p> : null}

      <div className="flex flex-col gap-8">
        <Section
          title={t("overview.upcoming")}
          actions={
            <Link href={TAX_PATHS.deadlines} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              {t("overview.allDeadlines")}
            </Link>
          }
        >
          {upcoming.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-5 py-6 text-sm text-muted-foreground">{t("overview.upcomingEmpty")}</p>
          ) : (
            <Table label={t("overview.upcoming")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("deadlines.columns.due")}</TableHead>
                  <TableHead>{t("deadlines.columns.title")}</TableHead>
                  <TableHead>{t("deadlines.columns.status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {upcoming.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">{dayIn(d.dueDate, lang)}</TableCell>
                    <TableCell>
                      <span className="block font-medium">{t.has(`kinds.${d.kind}`) ? t(`kinds.${d.kind}`) : d.kind}</span>
                      <span className="block text-xs text-muted-foreground">{d.title}</span>
                    </TableCell>
                    <TableCell>
                      <Badge tone={DEADLINE_TONES[d.status] ?? "neutral"}>{common(`status.taxDeadline.${d.status}`)}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section title={t("overview.estimates", { year })}>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <EstimateCard title={t("overview.inps")} estimate={inps} t={t} lang={lang} />
            <EstimateCard title={t("overview.taxReserve")} estimate={reserve} t={t} lang={lang} />
          </div>
        </Section>

        <Section title={t("overview.estimatesPrev", { year: year - 1 })}>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <EstimateCard title={t("overview.inps")} estimate={inpsPrev} t={t} lang={lang} />
            <EstimateCard title={t("overview.taxReserve")} estimate={reservePrev} t={t} lang={lang} />
          </div>
        </Section>

        <Section
          title={t("overview.drafts")}
          actions={
            <Link href={TAX_PATHS.f24} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              {t("nav.f24")}
            </Link>
          }
        >
          {drafts.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-5 py-6 text-sm text-muted-foreground">{t("overview.draftsEmpty")}</p>
          ) : (
            <Table label={t("overview.drafts")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("f24.columns.period")}</TableHead>
                  <TableHead>{t("f24.columns.status")}</TableHead>
                  <TableHead align="right">{t("f24.columns.total")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {drafts.slice(0, 5).map((d) => (
                  <TableRow key={d.id}>
                    <TableCell>
                      <Link href={`${TAX_PATHS.f24}/${d.id}`} className="rounded-xs text-accent underline-offset-4 hover:underline">
                        {d.period}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge tone={F24_TONES[d.status] ?? "neutral"}>{common(`status.f24.${d.status}`)}</Badge>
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

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-5 shadow-xs">
            <h2 className="text-sm font-semibold text-foreground">{t("overview.sdiTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("overview.sdiText")}</p>
            {access.can("invoices.read") ? (
              <Link href={ADMIN_ROUTES.invoices} className={buttonVariants({ variant: "outline", size: "sm", className: "self-start" })}>
                {t("overview.sdiLink")}
              </Link>
            ) : null}
          </section>
          <section className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-5 shadow-xs">
            <h2 className="text-sm font-semibold text-foreground">{t("overview.commercialistaTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("overview.commercialistaText")}</p>
          </section>
        </div>
      </div>
    </>
  );
}
