import type { Metadata } from "next";
import { ReservesSettingsForm } from "@/components/admin/setup/settings-forms";
import { settingsTabAccess } from "@/components/admin/setup/settings-guard";
import { SettingsDenied, SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("settings");
  return { title: `${t("title")} – ${t("tabs.reserves")}` };
}

export default async function ReservesSettingsPage() {
  const { allowed } = await settingsTabAccess("settings.write");
  const t = await getAdminTranslations("settings");
  if (!allowed) return <SettingsDenied active="reserves" title={t("tabs.reserves")} />;
  const settings = await getSettings();

  return (
    <AdminIntlProvider namespaces={["ops"]}>
      <SettingsHeader active="reserves" title={t("reserves.title")} description={t("reserves.description")} />
      <SettingsPanel className="max-w-3xl">
        <ReservesSettingsForm values={settings.reserves} />
      </SettingsPanel>
    </AdminIntlProvider>
  );
}
