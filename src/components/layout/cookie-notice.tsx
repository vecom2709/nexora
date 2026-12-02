"use client";

import { useSyncExternalStore } from "react";
import { Cookie } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { SHOP_ROUTES } from "@/lib/ui/routes";

const STORAGE_KEY = "cookie-notice-dismissed";
const CHANGE_EVENT = "cookie-notice-change";

// Faellt der Speicher aus (z. B. privater Modus), gilt das Schliessen fuer die laufende Sitzung.
let dismissedInMemory = false;

function isDismissed(): boolean {
  if (dismissedInMemory) return true;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function dismiss(): void {
  dismissedInMemory = true;
  try {
    window.localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    // Ohne Speicherzugriff bleibt es beim Merker im Arbeitsspeicher.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/**
 * Reiner Hinweis: Der Shop setzt nur technisch notwendige Cookies (Warenkorb, Anmeldung, Sprache, Darstellung).
 * Deshalb gibt es keine Einwilligungsabfrage und nichts, was vom Schliessen abhaengt.
 * Das Schliessen wird im localStorage gemerkt - dafuer wird kein weiteres Cookie gesetzt.
 */
export function CookieNotice() {
  const t = useTranslations("common");
  // Auf dem Server und beim ersten Client-Render verborgen: kein Flackern, keine Hydration-Abweichung.
  const dismissed = useSyncExternalStore(subscribe, isDismissed, () => true);
  if (dismissed) return null;

  return (
    <section
      aria-label={t("cookie.title")}
      data-print-hidden
      className="fixed inset-x-4 bottom-4 z-50 animate-slide-up rounded-xl border border-border bg-surface p-5 shadow-lg sm:right-auto sm:left-6 sm:bottom-6 sm:max-w-sm"
    >
      <div className="flex items-start gap-3">
        <Cookie aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-accent" />
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-sm font-semibold text-foreground">{t("cookie.title")}</h2>
            <p className="text-sm text-muted-foreground">{t("cookie.text")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button size="sm" variant="secondary" onClick={dismiss}>
              {t("cookie.dismiss")}
            </Button>
            <Link href={SHOP_ROUTES.legal.privacy} className="rounded-xs text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
              {t("cookie.more")}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
