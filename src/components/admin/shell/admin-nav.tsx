"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bug,
  Calculator,
  ChartColumn,
  ChartLine,
  CircleQuestionMark,
  ClipboardList,
  CreditCard,
  DatabaseBackup,
  Factory,
  FileText,
  Gauge,
  Headset,
  Landmark,
  LayoutDashboard,
  ListChecks,
  Megaphone,
  MessageSquareText,
  Menu,
  Package,
  Percent,
  Radar,
  Receipt,
  Scale,
  ScrollText,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Tags,
  Truck,
  Undo2,
  UserCog,
  Users,
  Wallet,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { Drawer } from "@/components/ui/dialog";
import { cn } from "@/lib/ui/cn";
import { activeAdminHref, type AdminNavGroupView, type AdminNavIcon } from "./nav-items";

const icons: Record<AdminNavIcon, LucideIcon> = {
  dashboard: LayoutDashboard,
  statistics: ChartLine,
  orders: ClipboardList,
  customers: Users,
  returns: Undo2,
  service: Headset,
  faq: CircleQuestionMark,
  reviews: MessageSquareText,
  discounts: Percent,
  products: Package,
  finder: Radar,
  pricing: Calculator,
  categories: Tags,
  suppliers: Factory,
  purchaseOrders: ShoppingCart,
  shipping: Truck,
  stripe: CreditCard,
  bank: Landmark,
  finance: Wallet,
  invoices: FileText,
  expenses: Receipt,
  reports: ChartColumn,
  taxes: Scale,
  marketing: Megaphone,
  control: Gauge,
  automation: Workflow,
  users: UserCog,
  settings: Settings,
  security: ShieldCheck,
  backups: DatabaseBackup,
  errors: Bug,
  system: Activity,
  auditLog: ScrollText,
  setup: ListChecks,
};

export type AdminNavProps = {
  groups: AdminNavGroupView[];
  /** Zugaenglicher Name der Navigation. */
  label: string;
  /** Hinweis, wenn die Rolle keinen Bereich sehen darf. */
  emptyLabel: string;
  onNavigate?: () => void;
  className?: string;
};

/** Navigationsliste der Verwaltung; markiert den aktuellen Bereich mit aria-current. */
export function AdminNav({ groups, label, emptyLabel, onNavigate, className }: AdminNavProps) {
  const pathname = usePathname();
  // Genau ein aktiver Punkt: der laengste passende Pfad (z. B. Systemstatus statt Fehlerprotokoll).
  const activeHref = activeAdminHref(pathname, groups.flatMap((group) => group.items.map((item) => item.href)));
  if (groups.length === 0) {
    return <p className={cn("px-3 text-sm text-muted-foreground", className)}>{emptyLabel}</p>;
  }
  return (
    <nav aria-label={label} className={cn("flex flex-col gap-6", className)}>
      {groups.map((group) => {
        const headingId = `admin-nav-${group.key}`;
        return (
          <div key={group.key} className="flex flex-col gap-1">
            {group.title ? (
              <p id={headingId} className="px-3 pb-1 text-[0.6875rem] font-semibold tracking-eyebrow text-subtle uppercase">
                {group.title}
              </p>
            ) : null}
            <ul className="flex flex-col gap-0.5" aria-labelledby={group.title ? headingId : undefined}>
              {group.items.map((item) => {
                const Icon = icons[item.icon];
                const active = item.href === activeHref;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "relative flex h-10 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors",
                        active
                          ? "bg-accent-soft text-accent before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-accent"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      <Icon aria-hidden="true" className="size-[1.125rem] shrink-0" strokeWidth={1.75} />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

export type AdminMobileNavProps = {
  groups: AdminNavGroupView[];
  labels: { nav: string; empty: string; open: string; close: string; title: string };
  /** Kopf der Seitenleiste (Logo). */
  header?: ReactNode;
  className?: string;
};

/** Menue-Button fuer kleine Bildschirme; oeffnet die Navigation als Seitenleiste. */
export function AdminMobileNav({ groups, labels, header, className }: AdminMobileNavProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={labels.open}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="inline-flex size-10 items-center justify-center rounded-md text-foreground transition-colors hover:bg-muted"
      >
        <Menu aria-hidden="true" className="size-5" />
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} side="left" title={labels.title} closeLabel={labels.close}>
        {header ? <div className="mb-6">{header}</div> : null}
        <AdminNav groups={groups} label={labels.nav} emptyLabel={labels.empty} onNavigate={() => setOpen(false)} />
      </Drawer>
    </div>
  );
}
