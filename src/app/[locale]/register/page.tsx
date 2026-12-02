import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { RegisterForm } from "@/components/shop/account/auth-forms";
import { firstParam, pageLocale } from "@/components/shop/account/guard";
import { localePath, safeNextPath } from "@/components/shop/account/next-path";
import { AuthShell } from "@/components/shop/account/parts";
import { isLocale } from "@/lib/countries";
import { getCurrentUser, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/server/auth";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const ta = await getTranslations({ locale, namespace: "auth" });
  return { title: ta("register.title"), robots: { index: false, follow: false } };
}

/** Registrierung eines Kundenkontos. Angemeldete Besucher gehen direkt weiter. */
export default async function RegisterPage({ params, searchParams }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const query = await searchParams;
  const next = safeNextPath(firstParam(query.next));

  const [ta, user] = await Promise.all([getTranslations({ locale, namespace: "auth" }), getCurrentUser()]);
  if (user && (!user.mfaEnabled || user.mfaVerified)) redirect(localePath(locale, next));

  return (
    <AuthShell eyebrow={ta("register.eyebrow")} title={ta("register.title")} description={ta("register.intro")}>
      <RegisterForm next={next} rules={{ minLength: PASSWORD_MIN_LENGTH, maxLength: PASSWORD_MAX_LENGTH }} />
    </AuthShell>
  );
}
