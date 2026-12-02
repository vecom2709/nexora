import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { SHOP_ROUTES } from "@/lib/ui/routes";

/** 404 innerhalb des Shops (ausgeloest durch notFound() in Seiten unter /[locale]). */
export default function LocaleNotFound() {
  const t = useTranslations("errors");
  return (
    <Container size="prose" className="flex flex-col items-center gap-6 py-section text-center">
      <p className="text-xs font-semibold tracking-eyebrow text-accent uppercase">404</p>
      <h1 className="font-display text-4xl font-medium tracking-display text-foreground sm:text-5xl">{t("notFound.title")}</h1>
      <p className="max-w-md text-lg text-muted-foreground">{t("notFound.text")}</p>
      <Button asChild size="lg">
        <Link href={SHOP_ROUTES.home}>{t("notFound.home")}</Link>
      </Button>
    </Container>
  );
}
