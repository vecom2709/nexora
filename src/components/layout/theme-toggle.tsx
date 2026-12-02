"use client";

import { useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/ui/cn";
import { THEME_COOKIE } from "@/lib/ui/routes";
import { DEFAULT_THEME, nextTheme, type ThemeChoice } from "@/lib/ui/theme";

export type ThemeLabels = { label: string; light: string; dark: string; system: string };

const defaultLabels: ThemeLabels = { label: "Darstellung", light: "Hell", dark: "Dunkel", system: "System" };

const icons = { light: Sun, dark: Moon, system: Monitor } as const;

/**
 * Wahl sofort anwenden und merken (technisch notwendiges Einstellungs-Cookie, ein Jahr). Der Standard (dunkle
 * Markendarstellung) braucht kein Cookie - es wird dann geloescht.
 */
function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  root.dataset.theme = choice;
  document.cookie =
    choice === DEFAULT_THEME
      ? `${THEME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
      : `${THEME_COOKIE}=${choice}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

export type ThemeToggleProps = {
  /** Aktuelle Wahl laut Cookie (vom Layout auf dem Server gelesen) - verhindert Flackern und Hydration-Abweichungen. */
  initial?: ThemeChoice;
  /** Shop: Texte aus "common" (theme.*); Verwaltung: Standard (deutsch). */
  labels?: ThemeLabels;
  /** Zusaetzlich zum Icon den Namen der aktuellen Einstellung zeigen. */
  showLabel?: boolean;
  className?: string;
};

/** Schaltet zwischen Dunkel (Marke), Hell und System um. */
export function ThemeToggle({ initial = DEFAULT_THEME, labels = defaultLabels, showLabel = false, className }: ThemeToggleProps) {
  const [choice, setChoice] = useState<ThemeChoice>(initial);
  const Icon = icons[choice];

  return (
    <button
      type="button"
      onClick={() => {
        const next = nextTheme(choice);
        applyTheme(next);
        setChoice(next);
      }}
      aria-label={`${labels.label}: ${labels[choice]}`}
      title={`${labels.label}: ${labels[choice]}`}
      className={cn(
        "inline-flex h-10 items-center justify-center gap-2 rounded-md text-sm font-medium text-foreground transition-colors duration-150 hover:bg-muted",
        showLabel ? "px-3" : "w-10",
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-5" />
      {showLabel ? <span aria-hidden="true">{labels[choice]}</span> : null}
    </button>
  );
}
