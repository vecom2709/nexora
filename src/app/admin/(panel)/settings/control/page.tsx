import type { Metadata } from "next";
import { Section } from "@/components/admin/ops/page-parts";
import { ControlSettingsForm, KillSwitchForm } from "@/components/admin/setup/settings-forms";
import { settingsTabAccess } from "@/components/admin/setup/settings-guard";
import { SettingsDenied, SettingsHeader } from "@/components/admin/setup/settings-nav";
import { Alert } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { can } from "@/lib/permissions";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("settings");
  return { title: `${t("title")} – ${t("tabs.control")}` };
}

export default async function ControlSettingsPage() {
  const { user, allowed } = await settingsTabAccess("control.read");
  const t = await getAdminTranslations("settings");
  if (!allowed) return <SettingsDenied active="control" title={t("tabs.control")} />;
  const { control } = await getSettings();
  const canWrite = can(user.role, "control.write");
  const canKill = can(user.role, "control.killswitch");
  const anyKill = control.killSwitches.purchaseOrders || control.killSwitches.sales || control.killSwitches.adSpend;

  return (
    <AdminIntlProvider namespaces={["ops"]}>
      <SettingsHeader active="control" title={t("control.title")} description={t("control.description")} />
      {anyKill ? (
        <Alert tone="danger" className="mb-6" title={t("control.kill.activeTitle")}>
          {(["purchaseOrders", "sales", "adSpend"] as const)
            .filter((key) => control.killSwitches[key])
            .map((key) => t(`control.kill.${key}`))
            .join(", ")}
        </Alert>
      ) : null}
      <Alert tone="info" className="mb-6" title={t("control.safeTitle")}>
        {t("control.safeText")}
      </Alert>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Section title={t("control.formTitle")} className="xl:col-span-2">
          <ControlSettingsForm values={control} disabled={!canWrite} note={canWrite ? undefined : t("readOnly")} />
        </Section>
        <Section title={t("control.kill.title")} description={t("control.kill.description")}>
          <KillSwitchForm values={control} disabled={!canKill} note={canKill ? undefined : t("readOnly")} />
        </Section>
      </div>
    </AdminIntlProvider>
  );
}
