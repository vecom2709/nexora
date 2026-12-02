import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand/logo";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { getAdminTranslations } from "@/i18n/admin";
import { readTheme } from "@/lib/ui/server";

/** Rahmen fuer Anmeldung und Zwei-Faktor-Abfrage: ruhige, zentrierte Spalte mit Logo, ohne Navigation und ohne Zugriffsschutz. */
export default async function AdminAuthLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [theme, t] = await Promise.all([
    readTheme(),
    getAdminTranslations("nav"),
  ]);
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <div className="flex justify-end p-4">
        <ThemeToggle
          initial={theme.choice}
          labels={{
            label: t("shell.theme.label"),
            light: t("shell.theme.light"),
            dark: t("shell.theme.dark"),
            system: t("shell.theme.system"),
          }}
        />
      </div>
      <main
        id="main"
        className="flex flex-1 items-center justify-center px-4 pb-16"
      >
        <div className="w-full max-w-sm">
          <div className="mb-8 flex justify-center">
            <BrandLogo
              name="NEXORA"
              tagline={t("shell.area")}
              size="lg"
              variant="full"
              className="items-center"
            />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
