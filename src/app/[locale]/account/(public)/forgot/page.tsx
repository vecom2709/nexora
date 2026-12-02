import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ForgotPasswordForm } from "@/components/shop/account/auth-forms";
import { pageLocale } from "@/components/shop/account/guard";
import { AuthShell } from "@/components/shop/account/parts";
import { isLocale } from "@/lib/countries";
import { PASSWORD_RESET_TTL_MINUTES } from "@/server/auth";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const ta = await getTranslations({ locale, namespace: "auth" });
  return { title: ta("forgot.title"), robots: { index: false, follow: false } };
}

/** Passwort vergessen - ohne Anmeldung erreichbar. */
export default async function ForgotPasswordPage({ params }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const ta = await getTranslations({ locale, namespace: "auth" });

  return (
    <AuthShell title={ta("forgot.title")} description={ta("forgot.intro", { minutes: PASSWORD_RESET_TTL_MINUTES })}>
      <ForgotPasswordForm />
    </AuthShell>
  );
}
