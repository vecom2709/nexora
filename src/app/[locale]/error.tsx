"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { SHOP_ROUTES } from "@/lib/ui/routes";

function digestOf(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "digest" in error) {
    const digest = (error as { digest?: unknown }).digest;
    return typeof digest === "string" && digest.length > 0 ? digest : null;
  }
  return null;
}

/** Fehlergrenze des Shops: Kopf- und Fusszeile bleiben stehen, der Inhalt bietet "Erneut versuchen". */
export default function LocaleError({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations("errors");
  const digest = digestOf(error);

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <Container size="prose" className="flex flex-col items-center gap-6 py-section text-center">
      <h1 className="font-display text-4xl font-medium tracking-display text-foreground">{t("page.title")}</h1>
      <p role="alert" className="max-w-md text-lg text-muted-foreground">
        {t("page.text")}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Button size="lg" onClick={() => retry()}>
          {t("page.retry")}
        </Button>
        <Button asChild size="lg" variant="outline">
          <Link href={SHOP_ROUTES.home}>{t("page.home")}</Link>
        </Button>
      </div>
      {digest ? <p className="font-mono text-xs text-subtle">{t("page.reference", { digest })}</p> : null}
    </Container>
  );
}
