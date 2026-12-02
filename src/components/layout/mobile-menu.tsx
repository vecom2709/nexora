"use client";

import { useState } from "react";
import { BadgePercent, GitCompareArrows, Heart, Menu, ShoppingBag, TrendingUp, User } from "lucide-react";
import { useTranslations } from "next-intl";
import { Drawer } from "@/components/ui/dialog";
import { Link } from "@/i18n/navigation";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import type { ThemeChoice } from "@/lib/ui/theme";
import { LocaleSwitcher } from "./locale-switcher";
import { discoverLinks, type DiscoverAvailability } from "./nav-links";
import { SearchForm } from "./search-form";
import { ThemeToggle } from "./theme-toggle";

export type MobileMenuProps = {
  categories: { slug: string; name: string }[];
  cartCount: number;
  wishlistCount: number;
  discover: DiscoverAvailability;
  theme: ThemeChoice;
  className?: string;
};

const linkClasses =
  "flex min-h-12 items-center gap-3 rounded-md px-3 text-base font-medium text-foreground transition-colors duration-150 hover:bg-muted";

/** Navigation fuer kleine Bildschirme: Suche, Kategorien, Konto, Warenkorb, Sprache und Darstellung in einer Seitenleiste. */
const DISCOVER_ICONS = { bestsellers: TrendingUp, offers: BadgePercent } as const;

const countPill = "ml-auto rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-accent-foreground tabular-nums";

export function MobileMenu({ categories, cartCount, wishlistCount, discover, theme, className }: MobileMenuProps) {
  const t = useTranslations("nav");
  const common = useTranslations("common");
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("menu.open")}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="inline-flex size-10 items-center justify-center rounded-md text-foreground transition-colors duration-150 hover:bg-muted"
      >
        <Menu aria-hidden="true" className="size-5" />
      </button>
      <Drawer open={open} onClose={close} side="left" title={t("menu.title")} closeLabel={t("menu.close")}>
        <div className="flex flex-col gap-6">
          <SearchForm id="mobile-search" />

          <nav aria-label={t("main")}>
            <ul className="flex flex-col">
              <li>
                <Link href={SHOP_ROUTES.home} onClick={close} className={linkClasses}>
                  {t("home")}
                </Link>
              </li>
              {categories.map((category) => (
                <li key={category.slug}>
                  <Link href={SHOP_ROUTES.category(category.slug)} onClick={close} className={linkClasses}>
                    {category.name}
                  </Link>
                </li>
              ))}
              {discoverLinks(discover).map((link) => {
                const Icon = DISCOVER_ICONS[link.key];
                return (
                  <li key={link.key}>
                    <Link href={link.href} onClick={close} className={linkClasses}>
                      <Icon aria-hidden="true" className="size-5 text-muted-foreground" />
                      {t(link.key)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          <ul className="flex flex-col border-t border-border pt-4">
            <li>
              <Link href={SHOP_ROUTES.wishlist} onClick={close} className={linkClasses}>
                <Heart aria-hidden="true" className="size-5 text-muted-foreground" />
                <span aria-hidden="true">{t("wishlist")}</span>
                <span className="sr-only">{t("wishlistCount", { count: wishlistCount })}</span>
                {wishlistCount > 0 ? (
                  <span aria-hidden="true" className={countPill}>
                    {wishlistCount}
                  </span>
                ) : null}
              </Link>
            </li>
            <li>
              <Link href={SHOP_ROUTES.compare} onClick={close} className={linkClasses}>
                <GitCompareArrows aria-hidden="true" className="size-5 text-muted-foreground" />
                {t("compare")}
              </Link>
            </li>
            <li>
              <Link href={SHOP_ROUTES.account} onClick={close} className={linkClasses}>
                <User aria-hidden="true" className="size-5 text-muted-foreground" />
                {t("account")}
              </Link>
            </li>
            <li>
              <Link href={SHOP_ROUTES.cart} onClick={close} className={linkClasses}>
                <ShoppingBag aria-hidden="true" className="size-5 text-muted-foreground" />
                <span aria-hidden="true">{t("cart")}</span>
                <span className="sr-only">{t("cartCount", { count: cartCount })}</span>
                {cartCount > 0 ? (
                  <span aria-hidden="true" className={countPill}>
                    {cartCount}
                  </span>
                ) : null}
              </Link>
            </li>
          </ul>

          <div className="flex flex-col gap-3 border-t border-border pt-5">
            <p className="px-1 text-xs font-semibold tracking-eyebrow text-subtle uppercase">{common("locale.label")}</p>
            <LocaleSwitcher variant="list" />
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
            <p className="px-1 text-xs font-semibold tracking-eyebrow text-subtle uppercase">{common("theme.label")}</p>
            <ThemeToggle
              initial={theme}
              showLabel
              labels={{
                label: common("theme.label"),
                light: common("theme.light"),
                dark: common("theme.dark"),
                system: common("theme.system"),
              }}
            />
          </div>
        </div>
      </Drawer>
    </div>
  );
}
