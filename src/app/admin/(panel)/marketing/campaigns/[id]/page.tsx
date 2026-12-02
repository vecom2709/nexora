import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BarChart3 } from "lucide-react";
import { CampaignForm } from "@/components/admin/marketing/forms";
import { dateInputValue, moneyInputValue } from "@/components/admin/marketing/form-data";
import { MarketingTabs, Section, marketingFormat, pageMarketing } from "@/components/admin/marketing/page-parts";
import { ProductTable } from "@/components/admin/marketing/product-table";
import { MARKETING_ROUTES } from "@/components/admin/marketing/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, EmptyState, Stat } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { DomainError } from "@/server/contracts";
import { getCampaign, getCampaignPerformance, listDiscountCodeOptions } from "@/server/marketing";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ id: string }> };

async function loadCampaign(id: string) {
  try {
    return await getCampaign(id);
  } catch (err) {
    if (err instanceof DomainError && err.code === "campaign_not_found") notFound();
    throw err;
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const t = await getAdminTranslations("marketing");
  return { title: t("campaigns.detailTitle", { id: (await params).id.slice(0, 8) }) };
}

export default async function CampaignPage({ params }: PageProps) {
  const { user, canWrite } = await pageMarketing("marketing.read");
  const { id } = await params;
  const campaign = await loadCampaign(id);
  const [t, common, fmt, discountCodes, performance] = await Promise.all([
    getAdminTranslations("marketing"),
    getAdminTranslations("common"),
    marketingFormat(),
    listDiscountCodeOptions(),
    getCampaignPerformance(campaign.id),
  ]);
  const sales = performance.sales;

  return (
    <AdminIntlProvider namespaces={["marketing"]}>
      <AdminPageHeader
        title={campaign.name}
        breadcrumbs={[
          { label: t("overview.title"), href: MARKETING_ROUTES.overview },
          { label: t("campaigns.title"), href: MARKETING_ROUTES.campaigns },
          { label: campaign.name },
        ]}
      />
      <MarketingTabs active="campaigns" user={user} />

      <div className="flex flex-col gap-8">
        <Section id="campaign-performance" title={t("campaigns.performanceTitle")} description={t("campaigns.performanceDescription")}>
          {sales === null ? (
            <Alert tone="warning" title={t("campaigns.noCodeTitle")}>
              {t("campaigns.noCodeText")}
            </Alert>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <Stat label={t("performance.orders")} value={fmt.number(sales.orders)} />
                <Stat label={t("performance.gross")} value={fmt.money(sales.grossCents)} hint={sales.refundedCents > 0 ? `${t("performance.refunded")}: ${fmt.money(sales.refundedCents)}` : undefined} />
                <Stat label={t("performance.net")} value={fmt.money(sales.netRevenueCents)} />
                <Stat
                  label={t("campaigns.fields.budget")}
                  value={performance.budgetCents !== null ? fmt.money(performance.budgetCents) : common("status.unknown")}
                  hint={t("campaigns.budgetPlanHint")}
                />
              </div>
              {performance.products.length > 0 ? (
                <ProductTable title={t("performance.topProducts")} rows={performance.products} />
              ) : (
                <EmptyState icon={<BarChart3 />} title={t("campaigns.noSalesTitle")} description={t("campaigns.noSalesText", { code: performance.discountCode ?? "" })} />
              )}
            </>
          )}
        </Section>

        <Section id="campaign-form" title={t("campaigns.formTitle")} description={t("campaigns.formDescription")}>
          <CampaignForm
            canWrite={canWrite}
            discountCodes={discountCodes}
            defaults={{
              id: campaign.id,
              name: campaign.name,
              channel: campaign.channel,
              status: campaign.status,
              discountCodeId: campaign.discountCodeId ?? "",
              startsAt: dateInputValue(campaign.startsAt),
              endsAt: dateInputValue(campaign.endsAt),
              budget: moneyInputValue(campaign.budgetCents),
              notes: campaign.notes ?? "",
            }}
          />
        </Section>
      </div>
    </AdminIntlProvider>
  );
}
