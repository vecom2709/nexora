import type { ReactNode } from "react";
import Link from "next/link";
import { ExternalLink, LogOut } from "lucide-react";
import { BrandLogo } from "@/components/brand/logo";
import { SkipLink } from "@/components/layout/skip-link";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { isAdminRole } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import type { ThemeChoice } from "@/lib/ui/theme";
import type { SessionUser } from "@/server/contracts";
import { AdminLocaleSwitcher } from "./admin-locale-switcher";
import { AdminMobileNav, AdminNav } from "./admin-nav";
import { adminNavForRole, labelAdminNav } from "./nav-items";

export type AdminShellProps = {
  user: Pick<SessionUser, "name" | "email" | "role">;
  shopName: string;
  theme: ThemeChoice;
  /** Adresse, an die das Abmelde-Formular per POST gesendet wird. */
  logoutAction?: string;
  children: ReactNode;
};

const headerButton =
  "inline-flex h-10 items-center gap-2 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";

/**
 * Rahmen der Verwaltung im OMLIVO-Stil: Seitenleiste mit Logo und rollenabhaengiger Navigation, Kopfzeile mit
 * Sprachumschalter (DE/IT), Hell/Dunkel-Umschalter, Benutzer und Abmelden. Texte aus dem Admin-Namensraum "nav"
 * in der Verwaltungssprache des Kontos. Zeigt je Rolle nur Bereiche, deren Berechtigung sie hat.
 */
export async function AdminShell({ user, shopName, theme, logoutAction = ADMIN_ROUTES.logout, children }: AdminShellProps) {
  const locale = await getAdminLocale();
  const [t, common] = await Promise.all([getAdminTranslations("nav", { locale }), getAdminTranslations("common", { locale })]);

  const groups = labelAdminNav(adminNavForRole(user.role), t, common);
  const displayName = user.name?.trim() || user.email;
  const roleLabel = common(`roles.${user.role}`);
  const languageName = { de: common("locale.de"), it: common("locale.it") };
  const area = t("shell.area");

  const logo = (
    <Link href={ADMIN_ROUTES.dashboard} className="flex min-w-0 rounded-md">
      <BrandLogo name={shopName} tagline={area} size="sm" />
    </Link>
  );

  return (
    <div className="flex min-h-dvh bg-background">
      <SkipLink label={t("shell.skipToContent")} />

      <aside data-print-hidden lang={locale} className="sticky top-0 hidden h-dvh w-68 shrink-0 flex-col border-r border-border bg-surface lg:flex">
        <div className="flex h-16 shrink-0 items-center border-b border-border px-5">{logo}</div>
        <div className="flex-1 overflow-y-auto px-3 py-5 [scrollbar-width:thin]">
          <AdminNav groups={groups} label={t("label")} emptyLabel={t("shell.noAccess")} />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header data-print-hidden lang={locale} className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b border-border bg-background/90 px-4 backdrop-blur-md sm:px-6">
          <AdminMobileNav
            className="lg:hidden"
            groups={groups}
            header={<BrandLogo name={shopName} tagline={area} size="sm" />}
            labels={{ nav: t("label"), empty: t("shell.noAccess"), open: t("shell.openMenu"), close: t("shell.closeMenu"), title: area }}
          />
          <div className="min-w-0 lg:hidden">
            <BrandLogo name={shopName} size="sm" className="hidden sm:inline-flex" />
            <BrandLogo name={shopName} size="sm" markOnly className="sm:hidden" />
          </div>

          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <a href="/" target="_blank" rel="noreferrer" className={`${headerButton} hidden xl:inline-flex`}>
              {t("shell.viewShop")}
              <ExternalLink aria-hidden="true" className="size-4" />
              <span className="sr-only">{t("shell.newWindow")}</span>
            </a>
            <AdminLocaleSwitcher
              current={locale}
              labels={{
                group: t("shell.locale.label"),
                de: languageName.de,
                it: languageName.it,
                switchToDe: t("shell.locale.switchTo", { language: languageName.de }),
                switchToIt: t("shell.locale.switchTo", { language: languageName.it }),
                failed: t("shell.locale.failed"),
              }}
            />
            <ThemeToggle
              initial={theme}
              labels={{ label: t("shell.theme.label"), light: t("shell.theme.light"), dark: t("shell.theme.dark"), system: t("shell.theme.system") }}
            />
            <div className="mx-1 hidden h-6 w-px bg-border sm:block" aria-hidden="true" />
            <div className="hidden min-w-0 flex-col items-end leading-tight md:flex">
              <span className="max-w-48 truncate text-sm font-medium text-foreground">{displayName}</span>
              <span className="max-w-48 truncate text-xs text-subtle">{user.name?.trim() ? user.email : roleLabel}</span>
            </div>
            <Badge tone={isAdminRole(user.role) ? "accent" : "neutral"} className="hidden md:inline-flex">
              {roleLabel}
            </Badge>
            <form method="post" action={logoutAction}>
              <button type="submit" className={`${headerButton} text-foreground`}>
                <LogOut aria-hidden="true" className="size-4" />
                <span className="hidden sm:inline">{t("shell.logout")}</span>
                <span className="sr-only sm:hidden">{t("shell.logout")}</span>
              </button>
            </form>
          </div>
        </header>

        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[96rem] flex-1 px-4 py-6 outline-none sm:px-6 sm:py-10">
          {children}
        </main>
      </div>
    </div>
  );
}
