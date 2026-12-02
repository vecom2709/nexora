import type { Metadata } from "next";
import { PricingSettingsForm } from "@/components/admin/setup/settings-forms";
import { settingsTabAccess } from "@/components/admin/setup/settings-guard";
import { SettingsDenied, SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("settings");
  return { title: `${t("title")} – ${t("tabs.pricing")}` };
}

export default async function PricingSettingsPage() {
  const { allowed } = await settingsTabAccess("settings.write");
  const t = await getAdminTranslations("settings");
  if (!allowed) return <SettingsDenied active="pricing" title={t("tabs.pricing")} />;
  const settings = await getSettings();

  return (
    <AdminIntlProvider namespaces={["ops"]}>
      <SettingsHeader active="pricing" title={t("pricing.title")} description={t("pricing.description")} />
      <SettingsPanel className="max-w-3xl">
        <PricingSettingsForm values={settings.pricing} />
      </SettingsPanel>
    </AdminIntlProvider>
  );
}
