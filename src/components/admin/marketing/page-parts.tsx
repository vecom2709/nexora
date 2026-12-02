import "server-only";
import type { ReactNode } from "react";
import { LinkTabs } from "@/components/admin/ops/page-parts";
import { Skeleton } from "@/components/ui";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { can, type Permission } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermissionOrRedirect } from "@/server/auth";
import type { SessionUser } from "@/server/contracts";
import { MARKETING_ROUTES, type MarketingTab } from "./routes";

/** Seitenschutz: ohne Sitzung zur Anmeldung, ohne Berechtigung DomainError("forbidden") (Fehlergrenze). */
export async function pageMarketing(permission: Permission = "marketing.read"): Promise<{ user: SessionUser; canWrite: boolean; canSettings: boolean }> {
  const user = await requirePermissionOrRedirect(permission, { loginPath: ADMIN_ROUTES.login });
  return { user, canWrite: can(user.role, "marketing.write"), canSettings: can(user.role, "settings.write") };
}

/** Navigation zwischen den Marketing-Seiten; Benachrichtigungen nur mit settings.write. */
export async function MarketingTabs({ active, user }: { active: MarketingTab; user: SessionUser }) {
  const t = await getAdminTranslations("marketing");
  const items: { key: MarketingTab; href: string }[] = [
    { key: "overview", href: MARKETING_ROUTES.overview },
    { key: "feed", href: MARKETING_ROUTES.feed },
    { key: "campaigns", href: MARKETING_ROUTES.campaigns },
    { key: "content", href: MARKETING_ROUTES.content },
  ];
  if (can(user.role, "settings.write")) items.push({ key: "notifications", href: MARKETING_ROUTES.notifications });
  return <LinkTabs label={t("tabs.label")} items={items.map((item) => ({ href: item.href, label: t(`tabs.${item.key}`), active: item.key === active }))} />;
}

/** Abschnitt mit Ueberschrift. */
export function Section({ title, description, actions, children, id }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={headingId} className="text-lg font-semibold text-foreground">
            {title}
          </h2>
          {description ? <p className="max-w-prose-wide text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Ladezustand der Marketing-Seiten. */
export async function MarketingSkeleton() {
  const t = await getAdminTranslations("common");
  return (
    <div role="status" aria-busy="true" aria-label={t("status.running")}>
      <div className="mb-6 flex flex-col gap-2">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <Skeleton className="mb-6 h-11 w-full" />
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

/** Formatierer in der Verwaltungssprache. */
export async function marketingFormat() {
  const locale = await getAdminLocale();
  const intlLocale = locale === "it" ? "it-IT" : "de-DE";
  const money = new Intl.NumberFormat(intlLocale, { style: "currency", currency: "EUR" });
  const number = new Intl.NumberFormat(intlLocale);
  const date = new Intl.DateTimeFormat(intlLocale, { dateStyle: "medium", timeZone: "Europe/Rome" });
  const dateTime = new Intl.DateTimeFormat(intlLocale, { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Rome" });
  return {
    locale,
    money: (cents: number) => money.format(cents / 100),
    number: (n: number) => number.format(n),
    date: (d: Date) => date.format(d),
    dateTime: (d: Date) => dateTime.format(d),
  };
}
