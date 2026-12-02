import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { VerifyEmailForm } from "@/components/shop/account/auth-forms";
import { firstParam, pageLocale } from "@/components/shop/account/guard";
import { AuthShell } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { getCurrentUser } from "@/server/auth";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{20,200}$/;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const ta = await getTranslations({ locale, namespace: "auth" });
  return { title: ta("verify.title"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/**
 * E-Mail-Adresse bestaetigen (Link aus der Mail) - ohne Anmeldung erreichbar.
 * Der Link wird erst per Klick eingeloest, damit ein Vorabruf durch Mailprogramme ihn nicht verbraucht.
 */
export default async function VerifyEmailPage({ params, searchParams }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const query = await searchParams;
  const token = firstParam(query.token) ?? "";
  const [ta, user] = await Promise.all([getTranslations({ locale, namespace: "auth" }), getCurrentUser()]);
  const signedIn = user !== null && (!user.mfaEnabled || user.mfaVerified);

  if (!TOKEN_SHAPE.test(token)) {
    return (
      <AuthShell title={ta("verify.title")}>
        <Alert
          tone="danger"
          title={ta("verify.invalidTitle")}
          action={
            <Button asChild size="sm">
              <Link href={signedIn ? ACCOUNT_ROUTES.overview : ACCOUNT_ROUTES.login}>{signedIn ? ta("verify.toAccount") : ta("verify.toLogin")}</Link>
            </Button>
          }
        >
          {ta("verify.invalidText")}
        </Alert>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={ta("verify.title")} description={ta("verify.intro")}>
      <VerifyEmailForm token={token} signedIn={signedIn} />
    </AuthShell>
  );
}
