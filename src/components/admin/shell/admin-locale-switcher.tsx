"use client";

import { useActionState } from "react";
import { setAdminLocaleAction } from "@/i18n/admin-actions";
import type { AdminLocale } from "@/i18n/admin-messages";
import { cn } from "@/lib/ui/cn";

export type AdminLocaleSwitcherProps = {
  current: AdminLocale;
  labels: {
    /** Name der Gruppe ("Sprache der Verwaltung"). */
    group: string;
    /** Ausgeschriebene Sprachnamen (in der jeweiligen Sprache). */
    de: string;
    it: string;
    /** "Verwaltung auf {language} umstellen" - bereits je Sprache aufgeloest. */
    switchToDe: string;
    switchToIt: string;
    failed: string;
  };
  className?: string;
};

const LOCALES: readonly AdminLocale[] = ["de", "it"];

/**
 * Umschalter Deutsch/Italienisch fuer die Verwaltung. Nutzt die Server Action setAdminLocaleAction
 * (prueft die Sitzung, speichert die Sprache am Konto, schreibt den Audit-Eintrag, laedt die Verwaltung neu).
 * Funktioniert auch ohne JavaScript als normales Formular.
 */
export function AdminLocaleSwitcher({ current, labels, className }: AdminLocaleSwitcherProps) {
  const [state, action, pending] = useActionState(setAdminLocaleAction, null);
  const active = state?.ok ? state.data.locale : current;

  return (
    <form action={action} className={cn("flex items-center", className)}>
      <div role="group" aria-label={labels.group} className="inline-flex h-9 items-center rounded-md border border-border bg-surface p-0.5">
        {LOCALES.map((locale) => {
          const selected = locale === active;
          return (
            <button
              key={locale}
              type="submit"
              name="locale"
              value={locale}
              lang={locale}
              aria-pressed={selected}
              aria-label={selected ? labels[locale] : locale === "de" ? labels.switchToDe : labels.switchToIt}
              title={labels[locale]}
              disabled={pending}
              className={cn(
                "inline-flex h-full min-w-9 items-center justify-center rounded-sm px-2 text-xs font-semibold tracking-wide uppercase transition-colors",
                selected ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60",
              )}
            >
              {locale}
            </button>
          );
        })}
      </div>
      <span role="status" className={cn(state && !state.ok ? "ml-2 text-xs text-danger" : "sr-only")}>
        {state && !state.ok ? labels.failed : ""}
      </span>
    </form>
  );
}
