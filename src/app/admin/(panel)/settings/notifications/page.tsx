import type { Metadata } from "next";
import { NotificationSettingsForm } from "@/components/admin/setup/settings-forms";
import { settingsTabAccess } from "@/components/admin/setup/settings-guard";
import { SettingsDenied, SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { Alert } from "@/components/ui";
import { env } from "@/lib/env";
import { telegramState } from "@/server/ops";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("settings");
  return { title: `${t("title")} – ${t("tabs.notifications")}` };
}

export default async function NotificationsSettingsPage() {
  const { allowed } = await settingsTabAccess("settings.write");
  const t = await getAdminTranslations("settings");
  if (!allowed) return <SettingsDenied active="notifications" title={t("tabs.notifications")} />;
  const settings = await getSettings();
  const telegram = telegramState(env().TELEGRAM_BOT_TOKEN, settings.notifications.telegramEnabled, settings.notifications.telegramChatId);
  const tokenSet = env().TELEGRAM_BOT_TOKEN.trim() !== "";

  return (
    <AdminIntlProvider namespaces={["ops"]}>
      <SettingsHeader active="notifications" title={t("notifications.title")} description={t("notifications.description")} />
        <Alert tone={telegram === "connected" ? "success" : "info"} className="mb-6" title={t("notifications.statusTitle")}>
          {telegram === "connected" ? t("notifications.statusConnected") : tokenSet ? t("notifications.statusIncomplete") : t("notifications.statusNoToken")}
        </Alert>
      <SettingsPanel className="max-w-3xl">
        <NotificationSettingsForm values={settings.notifications} />
      </SettingsPanel>
    </AdminIntlProvider>
  );
}
