import type { Metadata } from "next";
import { MarketingSettingsForm } from "@/components/admin/setup/settings-forms";
import { settingsTabAccess } from "@/components/admin/setup/settings-guard";
import { SettingsDenied, SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("settings");
  return { title: `${t("title")} – ${t("tabs.marketing")}` };
}

export default async function MarketingSettingsPage() {
  const { allowed } = await settingsTabAccess("settings.write");
  const t = await getAdminTranslations("settings");
  if (!allowed) return <SettingsDenied active="marketing" title={t("tabs.marketing")} />;
  const settings = await getSettings();

  return (
    <AdminIntlProvider namespaces={["ops"]}>
      <SettingsHeader active="marketing" title={t("marketing.title")} description={t("marketing.description")} />
      <SettingsPanel className="max-w-3xl">
        <MarketingSettingsForm values={settings.marketing} />
      </SettingsPanel>
    </AdminIntlProvider>
  );
}
