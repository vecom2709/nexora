import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen } from "lucide-react";
import { AdminFaqForm, AdminFaqTester } from "@/components/admin/service/forms";
import { ToneBadge } from "@/components/admin/service/parts";
import { firstValue, SERVICE_ADMIN_ROUTES } from "@/components/admin/service/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/layout";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { can } from "@/lib/permissions";
import { cn } from "@/lib/ui/cn";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { ANSWER_THRESHOLD, FAQ_LOCALES, listFaqEntries, type FaqLocale } from "@/server/assistant";
import { requirePermissionOrRedirect } from "@/server/auth";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("service");
  return { title: t("faq.metaTitle") };
}

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Wissensbasis des Assistenten: Liste je Sprache, neuer Eintrag, Abgleich testen. */
export default async function AdminFaqPage({ searchParams }: PageProps) {
  const user = await requirePermissionOrRedirect("service.read", { loginPath: ADMIN_ROUTES.login });
  const localeRaw = firstValue((await searchParams).locale);
  const locale = (FAQ_LOCALES as readonly string[]).includes(localeRaw) ? (localeRaw as FaqLocale) : undefined;
  const [t, entries] = await Promise.all([getAdminTranslations("service"), listFaqEntries({ locale, includeInactive: true })]);
  const canWrite = can(user.role, "service.write");
  const localeOptions = FAQ_LOCALES.map((value) => ({ value, label: t(`faq.locales.${value}`) }));
  const tabs = [{ key: "", label: t("faq.allLocales") }, ...localeOptions.map((o) => ({ key: o.value, label: o.label }))];

  return (
    <>
      <AdminPageHeader title={t("faq.title")} description={t("faq.description")} breadcrumbs={[{ label: t("inbox.title"), href: SERVICE_ADMIN_ROUTES.inbox }, { label: t("faq.back") }]} />

      <nav aria-label={t("faq.locale")} className="mb-4 flex flex-wrap gap-2">
        {tabs.map((tab) => {
          const active = (locale ?? "") === tab.key;
          return (
            <Link
              key={tab.key || "all"}
              href={tab.key ? `${SERVICE_ADMIN_ROUTES.faq}?locale=${tab.key}` : SERVICE_ADMIN_ROUTES.faq}
              aria-current={active ? "page" : undefined}
              className={cn(buttonVariants({ variant: active ? "secondary" : "ghost", size: "sm" }))}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <section aria-labelledby="faq-list" className="flex min-w-0 flex-col gap-3">
          <h2 id="faq-list" className="text-base font-semibold text-foreground">
            {t("faq.count", { count: entries.length })}
          </h2>
          {entries.length === 0 ? (
            <EmptyState icon={<BookOpen />} title={t("faq.emptyTitle")} description={t("faq.emptyText")} />
          ) : (
            <ul className="flex flex-col gap-3">
              {entries.map((entry) => (
                <li key={entry.id}>
                  <Card>
                    <CardContent className="flex flex-col gap-2 p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <ToneBadge tone="info">{entry.locale.toUpperCase()}</ToneBadge>
                        {entry.active ? null : <ToneBadge tone="neutral">{t("faq.inactive")}</ToneBadge>}
                        <span className="text-xs text-muted-foreground">#{entry.position}</span>
                      </div>
                      <p className="font-medium text-foreground">
                        {canWrite ? (
                          <Link href={SERVICE_ADMIN_ROUTES.faqEdit(entry.id)} className="text-accent underline-offset-4 hover:underline">
                            {entry.question}
                          </Link>
                        ) : (
                          entry.question
                        )}
                      </p>
                      <p className="line-clamp-3 text-sm whitespace-pre-line text-muted-foreground">{entry.answer}</p>
                      {entry.keywords.length > 0 ? <p className="text-xs text-muted-foreground">{entry.keywords.join(", ")}</p> : null}
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </section>

        <aside className="flex flex-col gap-6">
          <AdminIntlProvider namespaces={["service"]}>
            <Card>
              <CardContent className="flex flex-col gap-3 p-5">
                <h2 className="text-base font-semibold text-foreground">{t("faq.test.title")}</h2>
                <p className="text-sm text-muted-foreground">{t("faq.test.description")}</p>
                <AdminFaqTester localeOptions={localeOptions} answerThreshold={Math.round(ANSWER_THRESHOLD * 100)} />
              </CardContent>
            </Card>
            {canWrite ? (
              <Card>
                <CardContent className="flex flex-col gap-3 p-5">
                  <h2 className="text-base font-semibold text-foreground">{t("faq.new")}</h2>
                  <AdminFaqForm values={{ locale: locale ?? "it", question: "", answer: "", keywords: "", position: entries.length, active: true }} localeOptions={localeOptions} />
                </CardContent>
              </Card>
            ) : (
              <Alert tone="info">{t("ticket.readOnly")}</Alert>
            )}
          </AdminIntlProvider>
        </aside>
      </div>
    </>
  );
}
