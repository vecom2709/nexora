"use client";

import { useTransition } from "react";
import { Globe } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Dropdown } from "@/components/ui/dropdown";
import { usePathname, useRouter } from "@/i18n/navigation";
import { LOCALE_NAMES, routing } from "@/i18n/routing";
import type { Locale } from "@/lib/countries";
import { cn } from "@/lib/ui/cn";

export type LocaleSwitcherProps = {
  /** "menu": kompaktes Aufklappmenue (Kopfzeile); "list": alle Sprachen nebeneinander (mobiles Menue, Fussbereich). */
  variant?: "menu" | "list";
  /** Menue nach oben oeffnen (Fussbereich). */
  side?: "bottom" | "top";
  className?: string;
};

/** Wechselt die Sprache und bleibt dabei auf der aktuellen Seite (inklusive Suchparametern). */
export function LocaleSwitcher({ variant = "menu", side = "bottom", className }: LocaleSwitcherProps) {
  const t = useTranslations("common");
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const switchTo = (next: Locale) => {
    if (next === locale) return;
    const search = window.location.search;
    startTransition(() => {
      router.replace(`${pathname}${search}`, { locale: next, scroll: false });
    });
  };

  if (variant === "list") {
    return (
      <div role="group" aria-label={t("locale.label")} className={cn("flex flex-wrap gap-1.5", className)}>
        {routing.locales.map((entry) => (
          <button
            key={entry}
            type="button"
            lang={entry}
            aria-pressed={entry === locale}
            disabled={pending}
            onClick={() => switchTo(entry)}
            className="inline-flex h-10 items-center rounded-md border border-border px-3 text-sm font-medium text-foreground transition-colors duration-150 hover:bg-muted aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent"
          >
            {LOCALE_NAMES[entry]}
          </button>
        ))}
      </div>
    );
  }

  return (
    <Dropdown
      className={className}
      side={side}
      label={t("locale.current", { language: LOCALE_NAMES[locale] })}
      trigger={
        <>
          <Globe aria-hidden="true" className="size-5" />
          <span aria-hidden="true" className="uppercase">
            {locale}
          </span>
        </>
      }
      items={routing.locales.map((entry) => ({
        key: entry,
        label: LOCALE_NAMES[entry],
        lang: entry,
        selected: entry === locale,
        disabled: pending,
        onSelect: () => switchTo(entry),
      }))}
    />
  );
}
