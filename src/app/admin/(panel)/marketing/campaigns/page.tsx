import type { Metadata } from "next";
import Link from "next/link";
import { Megaphone, Plus } from "lucide-react";
import { MarketingTabs, marketingFormat, pageMarketing } from "@/components/admin/marketing/page-parts";
import { MARKETING_ROUTES } from "@/components/admin/marketing/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, Badge, EmptyState, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, buttonVariants } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { listCampaigns } from "@/server/marketing";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("marketing");
  return { title: t("campaigns.title") };
}

const STATUS_TONE = { draft: "neutral", scheduled: "info", active: "success", ended: "neutral" } as const;

export default async function CampaignsPage() {
  const { user, canWrite } = await pageMarketing("marketing.read");
  const [t, common, fmt, campaigns] = await Promise.all([getAdminTranslations("marketing"), getAdminTranslations("common"), marketingFormat(), listCampaigns()]);
  const newButton = canWrite ? (
    <Link href={MARKETING_ROUTES.newCampaign} className={buttonVariants({ variant: "primary" })}>
      <Plus aria-hidden="true" className="size-4" />
      {t("campaigns.new")}
    </Link>
  ) : null;

  return (
    <AdminIntlProvider namespaces={["marketing"]}>
      <AdminPageHeader title={t("campaigns.title")} description={t("campaigns.description")} actions={newButton} />
      <MarketingTabs active="campaigns" user={user} />
      <Alert tone="info" className="mb-6" title={t("campaigns.noSpendTitle")}>
        {t("campaigns.noSpendText")}
      </Alert>
      {campaigns.length === 0 ? (
        <EmptyState icon={<Megaphone />} title={t("campaigns.emptyTitle")} description={t("campaigns.emptyText")} action={newButton} />
      ) : (
        <Table label={t("campaigns.title")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("campaigns.fields.name")}</TableHead>
              <TableHead>{t("campaigns.fields.channel")}</TableHead>
              <TableHead>{t("campaigns.fields.status")}</TableHead>
              <TableHead>{t("campaigns.fields.discountCode")}</TableHead>
              <TableHead>{t("campaigns.period")}</TableHead>
              <TableHead className="text-right">{t("campaigns.fields.budget")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {campaigns.map((c) => (
              <TableRow key={c.id}>
                <TableCell>
                  <Link href={MARKETING_ROUTES.campaign(c.id)} className="font-medium underline underline-offset-4">
                    {c.name}
                  </Link>
                </TableCell>
                <TableCell>{t.has(`channels.${c.channel}`) ? t(`channels.${c.channel}`) : c.channel}</TableCell>
                <TableCell>
                  <Badge tone={STATUS_TONE[c.status]} dot>
                    {t(`campaignStatus.${c.status}`)}
                  </Badge>
                </TableCell>
                <TableCell className="font-mono text-xs">{c.discountCode ?? <span className="font-sans text-muted-foreground">{common("values.none")}</span>}</TableCell>
                <TableCell className="text-sm">
                  {c.startsAt ? fmt.date(c.startsAt) : t("campaigns.open")} – {c.endsAt ? fmt.date(c.endsAt) : t("campaigns.open")}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {c.budgetCents !== null ? (
                    <>
                      {fmt.money(c.budgetCents)} <span className="text-xs text-muted-foreground">({t("campaigns.plan")})</span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">{common("status.unknown")}</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </AdminIntlProvider>
  );
}
