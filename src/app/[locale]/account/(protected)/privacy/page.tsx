import type { Metadata } from "next";
import { Check, Download, Archive } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { DeleteAccountForm } from "@/components/shop/account/account-forms";
import { pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { localePath } from "@/components/shop/account/next-path";
import { AccountPageHeader, AccountSection } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { SHOP_ROUTES } from "@/lib/ui/routes";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("privacy.title") };
}

const linkClass = "rounded-xs font-medium text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover";

/** Datenschutz: Datenexport (Art. 15/20 DSGVO) und Kontoloeschung (Art. 17 DSGVO). */
export default async function AccountPrivacyPage({ params }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.privacy);
  const t = await getTranslations({ locale, namespace: "account" });

  const removed = [t("privacy.delete.removed.profile"), t("privacy.delete.removed.addresses"), t("privacy.delete.removed.sessions"), t("privacy.delete.removed.consents")];
  const kept = [t("privacy.delete.kept.orders"), t("privacy.delete.kept.invoices")];

  return (
    <>
      <AccountPageHeader
        title={t("privacy.title")}
        description={t.rich("privacy.intro", {
          link: (chunks) => (
            <Link href={SHOP_ROUTES.legal.privacy} className={linkClass}>
              {chunks}
            </Link>
          ),
        })}
      />

      <AccountSection id="privacy-export" title={t("privacy.export.title")} description={t("privacy.export.text")}>
        <Card>
          <CardContent className="flex flex-col gap-4 p-5 sm:p-8">
            <p className="text-sm text-muted-foreground">{t("privacy.export.contents")}</p>
            {/* Normales Formular (kein fetch): der Browser speichert die Antwort als Datei. */}
            <form method="post" action={localePath(locale, ACCOUNT_ROUTES.privacyExport)}>
              <Button type="submit" variant="outline">
                <Download aria-hidden="true" className="size-4" />
                {t("privacy.export.submit")}
              </Button>
            </form>
            <p className="text-sm text-muted-foreground">{t("privacy.export.note")}</p>
          </CardContent>
        </Card>
      </AccountSection>

      <AccountSection id="privacy-delete" title={t("privacy.delete.title")} description={t("privacy.delete.text")}>
        <Card className="border-danger/30">
          <CardContent className="flex flex-col gap-6 p-5 sm:p-8">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="flex flex-col gap-3">
                <h3 className="text-sm font-semibold text-foreground">{t("privacy.delete.removedTitle")}</h3>
                <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
                  {removed.map((entry) => (
                    <li key={entry} className="flex items-start gap-2.5">
                      <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
                      {entry}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-col gap-3">
                <h3 className="text-sm font-semibold text-foreground">{t("privacy.delete.keptTitle")}</h3>
                <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
                  {kept.map((entry) => (
                    <li key={entry} className="flex items-start gap-2.5">
                      <Archive aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                      {entry}
                    </li>
                  ))}
                </ul>
                <p className="text-sm text-muted-foreground">{t("privacy.delete.keptReason")}</p>
              </div>
            </div>

            {user.role === "customer" ? (
              <div className="max-w-xl border-t border-border pt-6">
                <DeleteAccountForm email={user.email} />
              </div>
            ) : (
              <Alert tone="info">{t("privacy.delete.staffNotice")}</Alert>
            )}
          </CardContent>
        </Card>
      </AccountSection>
    </>
  );
}
