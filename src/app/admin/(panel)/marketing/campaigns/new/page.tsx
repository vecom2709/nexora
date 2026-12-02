import type { Metadata } from "next";
import { CampaignForm } from "@/components/admin/marketing/forms";
import { MarketingTabs, Section, pageMarketing } from "@/components/admin/marketing/page-parts";
import { MARKETING_ROUTES } from "@/components/admin/marketing/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { listDiscountCodeOptions } from "@/server/marketing";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("marketing");
  return { title: t("campaigns.new") };
}

export default async function NewCampaignPage() {
  const { user } = await pageMarketing("marketing.write");
  const [t, discountCodes] = await Promise.all([getAdminTranslations("marketing"), listDiscountCodeOptions()]);
  return (
    <AdminIntlProvider namespaces={["marketing"]}>
      <AdminPageHeader
        title={t("campaigns.new")}
        breadcrumbs={[
          { label: t("overview.title"), href: MARKETING_ROUTES.overview },
          { label: t("campaigns.title"), href: MARKETING_ROUTES.campaigns },
          { label: t("campaigns.new") },
        ]}
      />
      <MarketingTabs active="campaigns" user={user} />
      <Section id="campaign-form" title={t("campaigns.formTitle")} description={t("campaigns.formDescription")}>
        <CampaignForm
          canWrite
          discountCodes={discountCodes}
          defaults={{ name: "", channel: "email", status: "draft", discountCodeId: "", startsAt: "", endsAt: "", budget: "", notes: "" }}
        />
      </Section>
    </AdminIntlProvider>
  );
}
