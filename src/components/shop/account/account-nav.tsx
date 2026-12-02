"use client";

import { FileLock2, Heart, LayoutDashboard, LifeBuoy, MapPin, Package, RotateCcw, ShieldCheck, Star, UserRound, type LucideIcon } from "lucide-react";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/ui/cn";
import { ACCOUNT_ROUTES } from "./routes";

export type AccountNavKey = "overview" | "orders" | "returns" | "support" | "wishlist" | "reviews" | "addresses" | "profile" | "security" | "privacy";

const ITEMS: { key: AccountNavKey; href: string; icon: LucideIcon; exact?: boolean }[] = [
  { key: "overview", href: ACCOUNT_ROUTES.overview, icon: LayoutDashboard, exact: true },
  { key: "orders", href: ACCOUNT_ROUTES.orders, icon: Package },
  { key: "returns", href: ACCOUNT_ROUTES.returns, icon: RotateCcw },
  { key: "support", href: ACCOUNT_ROUTES.support, icon: LifeBuoy },
  { key: "wishlist", href: ACCOUNT_ROUTES.wishlist, icon: Heart },
  { key: "reviews", href: ACCOUNT_ROUTES.reviews, icon: Star },
  { key: "addresses", href: ACCOUNT_ROUTES.addresses, icon: MapPin },
  { key: "profile", href: ACCOUNT_ROUTES.profile, icon: UserRound },
  { key: "security", href: ACCOUNT_ROUTES.security, icon: ShieldCheck },
  { key: "privacy", href: ACCOUNT_ROUTES.privacy, icon: FileLock2 },
];

/** Navigation des Kundenkontos: mobil als waagerecht scrollbare Leiste, ab lg als Seitenleiste. */
export function AccountNav({ label, labels }: { label: string; labels: Record<AccountNavKey, string> }) {
  const pathname = usePathname();

  return (
    <nav aria-label={label} className="-mx-gutter overflow-x-auto px-gutter lg:mx-0 lg:overflow-visible lg:px-0">
      <ul className="flex gap-1 lg:flex-col">
        {ITEMS.map(({ key, href, icon: Icon, exact }) => {
          const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
          return (
            <li key={key} className="shrink-0">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center gap-3 rounded-md px-3.5 text-sm font-medium whitespace-nowrap transition-colors duration-150",
                  active ? "bg-accent-soft text-accent" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon aria-hidden="true" className="size-4.5 shrink-0" />
                {labels[key]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
