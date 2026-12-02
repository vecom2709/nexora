import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ResetPasswordForm } from "@/components/shop/account/auth-forms";
import { firstParam, pageLocale } from "@/components/shop/account/guard";
import { AuthShell } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/server/auth";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Form des Tokens aus der Mail; der Wert selbst wird erst beim Absenden vom Auth-Modul geprueft. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{20,200}$/;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const ta = await getTranslations({ locale, namespace: "auth" });
  // Der Link enthaelt ein Geheimnis: nicht indexieren und keinen Referrer weitergeben.
  return { title: ta("reset.title"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** Neues Passwort setzen (Link aus der Mail) - ohne Anmeldung erreichbar. */
export default async function ResetPasswordPage({ params, searchParams }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const query = await searchParams;
  const token = firstParam(query.token) ?? "";
  const ta = await getTranslations({ locale, namespace: "auth" });

  if (!TOKEN_SHAPE.test(token)) {
    return (
      <AuthShell title={ta("reset.title")}>
        <Alert
          tone="danger"
          title={ta("reset.invalidTitle")}
          action={
            <Button asChild size="sm">
              <Link href={ACCOUNT_ROUTES.forgot}>{ta("reset.requestNew")}</Link>
            </Button>
          }
        >
          {ta("reset.invalidText")}
        </Alert>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={ta("reset.title")} description={ta("reset.intro")}>
      <ResetPasswordForm token={token} rules={{ minLength: PASSWORD_MIN_LENGTH, maxLength: PASSWORD_MAX_LENGTH }} />
    </AuthShell>
  );
}
