import type { Metadata } from "next";
import { NotificationSettingsForm, TestNotificationButton } from "@/components/admin/marketing/forms";
import { MarketingTabs, Section, pageMarketing } from "@/components/admin/marketing/page-parts";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, Badge, DataList } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getNotifyStatus } from "@/server/notify";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("marketing");
  return { title: t("notify.title") };
}

/** Benachrichtigungen an den Betreiber (E-Mail, optional Telegram). Lesen und Aendern: settings.write. */
export default async function NotificationsPage() {
  const { user } = await pageMarketing("settings.write");
  const [t, common, status, settings] = await Promise.all([getAdminTranslations("marketing"), getAdminTranslations("common"), getNotifyStatus(), getSettings()]);
  const tg = status.telegram;
  const telegramBadge =
    tg.state === "connected" ? (
      <Badge tone={tg.enabled ? "success" : "neutral"} dot>
        {tg.enabled ? t("notify.telegramReady") : common("status.disabled")}
      </Badge>
    ) : (
      <Badge tone="neutral" dot>
        {common("status.notConnected")}
      </Badge>
    );

  return (
    <AdminIntlProvider namespaces={["marketing"]}>
      <AdminPageHeader title={t("notify.title")} description={t("notify.description")} />
      <MarketingTabs active="notifications" user={user} />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <Section id="notify-settings" title={t("notify.settingsTitle")} description={t("notify.settingsDescription")}>
          <NotificationSettingsForm
            telegramEnabled={settings.notifications.telegramEnabled}
            telegramChatId={settings.notifications.telegramChatId}
            emailAdmin={settings.notifications.emailAdmin}
          />
        </Section>

        <div className="flex flex-col gap-8">
          <Section
            id="notify-email"
            title={t("notify.emailTitle")}
            actions={
              status.email.recipient ? (
                <Badge tone={status.email.smtpConfigured ? "success" : "warning"} dot>
                  {status.email.smtpConfigured ? t("notify.emailReady") : t("notify.smtpNotConfigured")}
                </Badge>
              ) : (
                <Badge tone="neutral" dot>
                  {common("status.notConnected")}
                </Badge>
              )
            }
          >
            <DataList
              items={[
                { label: t("notify.recipient"), value: status.email.recipient ?? common("status.notConfigured") },
                { label: t("notify.recipientSource"), value: status.email.source ? t(`notify.sources.${status.email.source}`) : common("values.none") },
              ]}
            />
            {!status.email.smtpConfigured ? <Alert tone="warning">{t("notify.smtpHint")}</Alert> : null}
            <TestNotificationButton channel="email" label={t("notify.testEmail")} />
          </Section>

          <Section id="notify-telegram" title={t("notify.telegramTitle")} actions={telegramBadge}>
            <DataList
              items={[
                { label: t("notify.token"), value: tg.tokenConfigured ? t("notify.tokenSet") : t("notify.tokenMissing") },
                { label: t("notify.chatId"), value: tg.chatIdConfigured ? t("notify.chatIdSet") : common("status.notConfigured") },
              ]}
            />
            {!tg.tokenConfigured ? <Alert tone="info" title={t("notify.setupTitle")}>{t("notify.setupText")}</Alert> : null}
            <p className="text-sm text-muted-foreground">{t("notify.privacy")}</p>
            <TestNotificationButton channel="telegram" label={t("notify.testTelegram")} />
          </Section>
        </div>
      </div>
    </AdminIntlProvider>
  );
}
