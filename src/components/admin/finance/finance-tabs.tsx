import "server-only";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { getAdminTranslations } from "@/i18n/admin";
import type { Permission } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { queryString } from "./format";
import { presetRanges } from "./i18n-format";
import { SubNav } from "./parts";

export const FINANCE_PATHS = {
  dashboard: ADMIN_ROUTES.finance,
  journal: `${ADMIN_ROUTES.finance}/journal`,
  periods: `${ADMIN_ROUTES.finance}/periods`,
  dashboardExport: `${ADMIN_ROUTES.finance}/export/dashboard`,
  journalCsv: `${ADMIN_ROUTES.finance}/journal/export`,
  taxes: "/admin/taxes",
} as const;

export type FinanceTab = "dashboard" | "journal" | "periods";

/** Unternavigation der Finanzen (zweisprachig); Eintraege nur mit passender Berechtigung. */
export async function FinanceTabs({ active, can }: { active: FinanceTab; can: (permission: Permission) => boolean }) {
  const t = await getAdminTranslations("finance");
  const items = [
    { key: "dashboard", href: FINANCE_PATHS.dashboard, label: t("nav.dashboard") },
    { key: "journal", href: FINANCE_PATHS.journal, label: t("nav.journal") },
    { key: "periods", href: FINANCE_PATHS.periods, label: t("nav.periods") },
    ...(can("expenses.read") ? [{ key: "expenses", href: ADMIN_ROUTES.expenses, label: t("nav.expenses") }] : []),
    ...(can("invoices.read") ? [{ key: "invoices", href: ADMIN_ROUTES.invoices, label: t("nav.invoices") }] : []),
    { key: "reports", href: ADMIN_ROUTES.reports, label: t("nav.reports") },
    ...(can("tax.read") ? [{ key: "taxes", href: FINANCE_PATHS.taxes, label: t("nav.taxes") }] : []),
  ];
  return <SubNav items={items} active={active} label={t("nav.label")} />;
}

/** Schnellauswahl des Zeitraums (zweisprachig). */
export async function FinancePresets({
  base,
  today,
  active,
  extra = {},
}: {
  base: string;
  today: string;
  active: { from: string; to: string };
  extra?: Record<string, string | number | undefined>;
}) {
  const t = await getAdminTranslations("finance");
  return (
    <nav aria-label={t("presets.label")} className="mb-4">
      <ul className="flex flex-wrap gap-2">
        {presetRanges(today).map((preset) => {
          const current = preset.from === active.from && preset.to === active.to;
          return (
            <li key={preset.key}>
              <Link
                href={`${base}${queryString({ ...extra, from: preset.from, to: preset.to })}`}
                aria-current={current ? "true" : undefined}
                className={buttonVariants({ variant: current ? "secondary" : "outline", size: "sm" })}
              >
                {t(`presets.${preset.key}`)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
