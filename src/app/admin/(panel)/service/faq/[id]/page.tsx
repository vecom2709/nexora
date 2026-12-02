import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminFaqDeleteButton, AdminFaqForm } from "@/components/admin/service/forms";
import { SERVICE_ADMIN_ROUTES } from "@/components/admin/service/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { FAQ_LOCALES, getFaqEntry } from "@/server/assistant";
import { requirePermissionOrRedirect } from "@/server/auth";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("service");
  return { title: t("faq.edit") };
}

type PageProps = { params: Promise<{ id: string }> };

/** FAQ-Eintrag bearbeiten oder loeschen (Berechtigung service.write). */
export default async function AdminFaqEditPage({ params }: PageProps) {
  await requirePermissionOrRedirect("service.write", { loginPath: ADMIN_ROUTES.login });
  const { id } = await params;
  const entry = await getFaqEntry(id);
  if (!entry) notFound();
  const t = await getAdminTranslations("service");
  const localeOptions = FAQ_LOCALES.map((value) => ({ value, label: t(`faq.locales.${value}`) }));

  return (
    <>
      <AdminPageHeader title={t("faq.edit")} description={entry.question} breadcrumbs={[{ label: t("faq.back"), href: SERVICE_ADMIN_ROUTES.faq }, { label: t("faq.edit") }]} />
      <AdminIntlProvider namespaces={["service"]}>
        <div className="flex max-w-3xl flex-col gap-6">
          <Card>
            <CardContent className="p-5">
              <AdminFaqForm
                values={{ id: entry.id, locale: entry.locale, question: entry.question, answer: entry.answer, keywords: entry.keywords.join(", "), position: entry.position, active: entry.active }}
                localeOptions={localeOptions}
              />
            </CardContent>
          </Card>
          <AdminFaqDeleteButton id={entry.id} />
        </div>
      </AdminIntlProvider>
    </>
  );
}
