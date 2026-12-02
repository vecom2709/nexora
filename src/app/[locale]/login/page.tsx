import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { LoginForm, TotpForm } from "@/components/shop/account/auth-forms";
import { firstParam, pageLocale } from "@/components/shop/account/guard";
import { localePath, safeNextPath } from "@/components/shop/account/next-path";
import { AuthShell } from "@/components/shop/account/parts";
import { Alert } from "@/components/ui/alert";
import { isLocale } from "@/lib/countries";
import { getCurrentUser } from "@/server/auth";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const ta = await getTranslations({ locale, namespace: "auth" });
  return { title: ta("login.title"), robots: { index: false, follow: false } };
}

/**
 * Anmeldung. Liest das Sitzungs-Cookie und ist damit immer dynamisch.
 * ?next= wird gegen Open Redirects geprueft; wartet die Sitzung auf den zweiten Faktor, erscheint die Code-Abfrage.
 */
export default async function LoginPage({ params, searchParams }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const query = await searchParams;
  const next = safeNextPath(firstParam(query.next));
  const notice = firstParam(query.notice);

  const [ta, user] = await Promise.all([getTranslations({ locale, namespace: "auth" }), getCurrentUser()]);

  if (user && (!user.mfaEnabled || user.mfaVerified)) redirect(localePath(locale, next));

  if (user) {
    return (
      <AuthShell eyebrow={ta("totp.eyebrow")} title={ta("totp.title")} description={ta("totp.intro", { email: user.email })}>
        <TotpForm next={next} />
      </AuthShell>
    );
  }

  return (
    <AuthShell eyebrow={ta("login.eyebrow")} title={ta("login.title")} description={ta("login.intro")}>
      <div className="flex flex-col gap-5">
        {notice === "deleted" ? (
          <Alert tone="success" title={ta("login.deletedTitle")}>
            {ta("login.deletedText")}
          </Alert>
        ) : null}
        <LoginForm next={next} />
      </div>
    </AuthShell>
  );
}
