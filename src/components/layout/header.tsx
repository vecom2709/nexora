import { GitCompareArrows, Heart, LayoutDashboard, ShoppingBag, User } from "lucide-react";
import { useTranslations } from "next-intl";
import { BrandLogo } from "@/components/brand/logo";
import { Container } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { ADMIN_ROUTES, SHOP_ROUTES } from "@/lib/ui/routes";
import type { ThemeChoice } from "@/lib/ui/theme";
import { LocaleSwitcher } from "./locale-switcher";
import { MobileMenu } from "./mobile-menu";
import {
  badgeCount,
  discoverLinks,
  inlineCategoryCount,
  type DiscoverAvailability,
} from "./nav-links";
import { SearchForm } from "./search-form";
import { ThemeToggle } from "./theme-toggle";

export type HeaderCategory = { slug: string; name: string };

export type HeaderProps = {
  /** Shopname aus den Einstellungen. */
  shopName: string;
  /** Hauptkategorien fuer die Navigation (oberste Ebene). */
  categories: HeaderCategory[];
  /** Anzahl der Artikel im Warenkorb (CartView.itemCount). */
  cartCount: number;
  /** Sichtbare Eintraege der Wunschliste (Kunde oder Gast-Cookie). */
  wishlistCount: number;
  /** Bestseller/Angebote nur verlinken, wenn es sie tatsaechlich gibt. */
  discover: DiscoverAvailability;
  /** Aktuelle Darstellungswahl laut Cookie. */
  theme: ThemeChoice;
  /** Angemeldetes Konto der Verwaltung (Eigentuemer, Admin, Mitarbeiter): zeigt den Weg in die Verwaltung. */
  backoffice?: boolean;
};

const iconLink =
  "relative inline-flex size-10 items-center justify-center rounded-md text-foreground transition-colors duration-150 hover:bg-muted";

const navLink =
  "relative inline-flex h-10 items-center rounded-md px-3 text-[0.8125rem] font-medium tracking-wide whitespace-nowrap text-muted-foreground transition-colors duration-200 after:absolute after:inset-x-3 after:bottom-1.5 after:h-px after:origin-left after:scale-x-0 after:bg-gold after:transition-transform after:duration-300 hover:text-foreground hover:after:scale-x-100 motion-reduce:after:transition-none";

const countBadge =
  "absolute top-0.5 right-0 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-accent px-1 text-[0.6875rem] leading-none font-semibold text-accent-foreground tabular-nums";

/** Kopfzeile des Shops: Logo, Kategorien, Bestseller/Angebote, Suche, Sprache, Darstellung, Vergleich, Wunschliste, Konto, Warenkorb. */
export function Header({
  shopName,
  categories,
  cartCount,
  wishlistCount,
  discover,
  theme,
  backoffice = false,
}: HeaderProps) {
  const t = useTranslations("nav");
  const common = useTranslations("common");
  const extra = discoverLinks(discover);
  const inline = categories.slice(
    0,
    inlineCategoryCount(categories.length, extra.length),
  );

  return (
    <header
      data-print-hidden
      // Navigation in Deep Black (in jeder Darstellung schwarz-gold), leicht durchscheinend beim Scrollen.
      className="brand-stage sticky top-0 z-40 border-b border-border bg-[#101010]/92 backdrop-blur-md backdrop-saturate-150"
    >
      <Container className="flex h-16 items-center gap-2 sm:gap-4">
        <MobileMenu
          categories={categories}
          cartCount={cartCount}
          wishlistCount={wishlistCount}
          discover={discover}
          theme={theme}
          className="lg:hidden"
        />

        <Link
          href={SHOP_ROUTES.home}
          aria-label={t("homeLabel", { shop: shopName })}
          className="flex shrink-0 items-center rounded-md py-1"
        >
          <BrandLogo
            name={shopName}
            size="md"
            priority
            // Auf schmalen Bildschirmen etwas kleiner, damit alle Symbole Platz haben.
            className="max-sm:[&_img:first-child]:h-7 max-sm:[&_img:last-child]:h-3"
          />
        </Link>

        {inline.length + extra.length > 0 ? (
          <nav
            aria-label={t("main")}
            className="ml-4 hidden min-w-0 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [mask-image:linear-gradient(to_right,#000_calc(100%-2rem),transparent)] lg:block"
          >
            <ul className="flex items-center gap-1">
              {inline.map((category) => (
                <li key={category.slug}>
                  <Link
                    href={SHOP_ROUTES.category(category.slug)}
                    className={navLink}
                  >
                    {category.name}
                  </Link>
                </li>
              ))}
              {extra.map((link) => (
                <li key={link.key}>
                  <Link href={link.href} className={navLink}>
                    {t(link.key)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}

        <div className="ml-auto flex items-center gap-0.5 sm:gap-1">
          <SearchForm className="mr-2 hidden w-56 md:block xl:w-72" />
          <LocaleSwitcher className="hidden lg:inline-block" />
          <ThemeToggle
            className="hidden lg:inline-flex"
            initial={theme}
            labels={{
              label: common("theme.label"),
              light: common("theme.light"),
              dark: common("theme.dark"),
              system: common("theme.system"),
            }}
          />
          <Link
            href={SHOP_ROUTES.compare}
            aria-label={t("compare")}
            title={t("compare")}
            className={`${iconLink} hidden lg:inline-flex`}
          >
            <GitCompareArrows aria-hidden="true" className="size-5" />
          </Link>
          <Link
            href={SHOP_ROUTES.wishlist}
            aria-label={t("wishlistCount", { count: wishlistCount })}
            title={t("wishlist")}
            className={`${iconLink} hidden sm:inline-flex`}
          >
            <Heart aria-hidden="true" className="size-5" />
            {wishlistCount > 0 ? (
              <span aria-hidden="true" className={countBadge}>
                {badgeCount(wishlistCount)}
              </span>
            ) : null}
          </Link>
          {backoffice ? (
            // Verwaltung ist nicht sprachabhaengig: normaler Link statt des i18n-Links.
            <a href={ADMIN_ROUTES.dashboard} aria-label={t("admin")} title={t("admin")} className={`${iconLink} text-gold`}>
              <LayoutDashboard aria-hidden="true" className="size-5" />
            </a>
          ) : null}
          <Link
            href={SHOP_ROUTES.account}
            aria-label={t("account")}
            className={`${iconLink} hidden sm:inline-flex`}
          >
            <User aria-hidden="true" className="size-5" />
          </Link>
          <Link
            href={SHOP_ROUTES.cart}
            aria-label={t("cartCount", { count: cartCount })}
            className={iconLink}
          >
            <ShoppingBag aria-hidden="true" className="size-5" />
            {cartCount > 0 ? (
              <span aria-hidden="true" className={countBadge}>
                {badgeCount(cartCount)}
              </span>
            ) : null}
          </Link>
        </div>
      </Container>
    </header>
  );
}
