export type ThemeChoice = "light" | "dark" | "system";

/** Wert des Theme-Cookies in das data-theme-Attribut uebersetzen (undefined = Systemeinstellung). */
export function themeAttribute(cookieValue: string | undefined | null): "light" | "dark" | undefined {
  return cookieValue === "light" || cookieValue === "dark" ? cookieValue : undefined;
}

/** Reihenfolge des Umschalters: System -> Hell -> Dunkel -> System. */
export function nextTheme(current: ThemeChoice): ThemeChoice {
  return current === "system" ? "light" : current === "light" ? "dark" : "system";
}
