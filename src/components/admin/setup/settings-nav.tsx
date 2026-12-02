import type { ReactNode } from "react";
import Link from "next/link";
import { SubNav } from "@/components/admin/finance/parts";
import { SETTINGS_TAB_KEYS, SETTINGS_TABS, type SettingsTabKey } from "@/components/admin/ops/system/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { buttonVariants } from "@/components/ui/button";
import { getAdminTranslations } from "@/i18n/admin";

/**
 * Kopf und Reiter der Einstellungen (bestehende Reiter plus Control, Preise, Ruecklagen, Benachrichtigungen,
 * Marketing, Compliance). Gleiche Schnittstelle wie die fruehere Komponente aus finance/settings-nav,
 * die Reiterbeschriftungen sind zweisprachig (Namensraum "settings").
 */

/** Pfade der Reiter; Schluessel wie in der frueheren SETTINGS_ROUTES-Konstante. */
export const SETTINGS_ROUTES = SETTINGS_TABS;
export type SettingsTab = SettingsTabKey;

export async function SettingsHeader({ active, title, description, actions }: { active: SettingsTab; title: string; description: ReactNode; actions?: ReactNode }) {
  const t = await getAdminTranslations("settings");
  const items = SETTINGS_TAB_KEYS.map((key) => ({ key, href: SETTINGS_TABS[key], label: t(`tabs.${key}`) }));
  return (
    <>
      <AdminPageHeader
        title={title}
        description={description}
        breadcrumbs={[{ label: t("title"), href: SETTINGS_TABS.shop }, { label: items.find((item) => item.key === active)?.label ?? title }]}
        actions={actions}
      />
      <SubNav items={items} active={active} label={t("tabsLabel")} />
    </>
  );
}

/** Inhalt eines Reiters ohne die noetige Berechtigung: Hinweis und Weg zum eigenen Konto. */
export async function SettingsDenied({ active, title }: { active: SettingsTab; title: string }) {
  const t = await getAdminTranslations("settings");
  return (
    <>
      <SettingsHeader active={active} title={title} description={t("denied.description")} />
      <div className="rounded-xl border border-border bg-surface p-8 text-center shadow-xs">
        <p className="text-base font-semibold text-foreground">{t("denied.title")}</p>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{t("denied.text")}</p>
      </div>
      <p className="mt-6 text-center">
        <Link href={SETTINGS_TABS.account} className={buttonVariants({ variant: "outline", size: "sm" })}>
          {t("denied.toAccount")}
        </Link>
      </p>
    </>
  );
}

/** Rahmen fuer ein Einstellungsformular. */
export function SettingsPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-border bg-surface p-5 shadow-xs sm:p-6 ${className ?? ""}`}>{children}</div>;
}
