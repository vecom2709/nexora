import type { ReactNode } from "react";
import type { Metadata } from "next";
import { LogOut } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountNav } from "@/components/shop/account/account-nav";
import { pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/ui/layout";

/** Persoenliche Seiten: nie indexieren. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

type LayoutProps = { children: ReactNode; params: Promise<{ locale: string }> };

/**
 * Rahmen des Kundenkontos: Navigation, angemeldete Adresse, Abmelden.
 * Liest das Sitzungs-Cookie (immer dynamisch). Der Schutz hier ist nur die erste Stufe - jede Seite,
 * jede Server Action und jeder Route Handler prueft die Anmeldung zusaetzlich selbst.
 */
export default async function AccountLayout({ children, params }: LayoutProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.overview);
  const t = await getTranslations({ locale, namespace: "account" });

  return (
    <Container className="py-10 lg:py-14">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-14">
        <aside className="flex min-w-0 flex-col gap-5 lg:sticky lg:top-24 lg:self-start" data-print-hidden>
          <div className="flex flex-col gap-1">
            <p className="text-xs font-semibold tracking-eyebrow text-accent uppercase">{t("nav.title")}</p>
            <p className="truncate text-sm text-muted-foreground" title={user.email}>
              {t("nav.signedInAs", { email: user.email })}
            </p>
          </div>
          <AccountNav
            label={t("nav.label")}
            labels={{
              overview: t("nav.overview"),
              orders: t("nav.orders"),
              returns: t("nav.returns"),
              support: t("nav.support"),
              wishlist: t("nav.wishlist"),
              reviews: t("nav.reviews"),
              addresses: t("nav.addresses"),
              profile: t("nav.profile"),
              security: t("nav.security"),
              privacy: t("nav.privacy"),
            }}
          />
          <form method="post" action={ACCOUNT_ROUTES.logout} className="border-t border-border pt-4">
            <input type="hidden" name="locale" value={locale} />
            <Button type="submit" variant="ghost" className="w-full justify-start gap-3 px-3.5 text-muted-foreground hover:text-foreground">
              <LogOut aria-hidden="true" className="size-4.5" />
              {t("nav.logout")}
            </Button>
          </form>
        </aside>
        <div className="flex min-w-0 flex-col gap-10">{children}</div>
      </div>
    </Container>
  );
}
