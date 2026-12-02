import type { Metadata } from "next";
import { MonitorSmartphone } from "lucide-react";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { ChangePasswordForm, LogoutEverywhereButton, RevokeSessionButton } from "@/components/shop/account/account-forms";
import { pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { AccountPageHeader, AccountSection, describeUserAgent } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { isLocale } from "@/lib/countries";
import { listSessions, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, PASSWORD_MIN_LENGTH_STAFF } from "@/server/auth";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("security.title") };
}

/** Sicherheit: Passwort aendern, aktive Sitzungen einsehen und beenden, ueberall abmelden. */
export default async function AccountSecurityPage({ params }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.security);

  const [t, format, sessions] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getFormatter({ locale }),
    listSessions(user.id),
  ]);

  // Aktuelle Sitzung zuerst.
  const ordered = [...sessions].sort((a, b) => Number(b.current) - Number(a.current));
  const others = sessions.filter((session) => !session.current).length;
  const minLength = user.role === "customer" ? PASSWORD_MIN_LENGTH : PASSWORD_MIN_LENGTH_STAFF;

  return (
    <>
      <AccountPageHeader title={t("security.title")} description={t("security.intro")} />

      <AccountSection id="security-password" title={t("security.passwordTitle")} description={t("security.passwordText")}>
        <Card>
          <CardContent className="max-w-xl p-5 sm:p-8">
            <ChangePasswordForm email={user.email} rules={{ minLength, maxLength: PASSWORD_MAX_LENGTH }} />
          </CardContent>
        </Card>
      </AccountSection>

      <AccountSection id="security-sessions" title={t("security.sessionsTitle")} description={t("security.sessionsText")}>
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
          {ordered.map((session) => {
            const { browser, system } = describeUserAgent(session.userAgent);
            const device = [browser, system].filter(Boolean).join(" · ") || t("security.unknownDevice");
            return (
              <li key={session.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-4 sm:px-5">
                <div className="flex min-w-0 items-start gap-3">
                  <MonitorSmartphone aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                  <div className="flex min-w-0 flex-col gap-0.5 text-sm">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                      {device}
                      {session.current ? <Badge tone="accent">{t("security.currentSession")}</Badge> : null}
                    </p>
                    <p className="text-muted-foreground">
                      {t("security.signedInAt", { date: format.dateTime(session.createdAt, { dateStyle: "medium", timeStyle: "short" }) })}
                    </p>
                    {session.ip ? <p className="break-all text-muted-foreground">{t("security.ipAddress", { ip: session.ip })}</p> : null}
                  </div>
                </div>
                {session.current ? null : <RevokeSessionButton sessionId={session.id} />}
              </li>
            );
          })}
        </ul>
        <div className="flex flex-col gap-2">
          <LogoutEverywhereButton disabled={others === 0} />
          {others === 0 ? <p className="text-sm text-muted-foreground">{t("security.noOtherSessions")}</p> : null}
        </div>
      </AccountSection>
    </>
  );
}
