import type { Metadata } from "next";
import { ComplianceSettingsForm } from "@/components/admin/setup/settings-forms";
import { settingsTabAccess } from "@/components/admin/setup/settings-guard";
import { SettingsDenied, SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("settings");
  return { title: `${t("title")} – ${t("tabs.compliance")}` };
}

export default async function ComplianceSettingsPage() {
  const { allowed } = await settingsTabAccess("settings.write");
  const t = await getAdminTranslations("settings");
  if (!allowed) return <SettingsDenied active="compliance" title={t("tabs.compliance")} />;
  const settings = await getSettings();

  return (
    <AdminIntlProvider namespaces={["ops"]}>
      <SettingsHeader active="compliance" title={t("compliance.title")} description={t("compliance.description")} />
      <SettingsPanel className="max-w-3xl">
        <ComplianceSettingsForm values={settings.compliance} />
      </SettingsPanel>
    </AdminIntlProvider>
  );
}
