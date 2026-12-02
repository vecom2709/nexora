export type ThemeChoice = "light" | "dark" | "system";

/** Standard ohne Cookie: die dunkle OMLIVO-Markendarstellung. */
export const DEFAULT_THEME: ThemeChoice = "dark";

/** Cookie-Wert in die Darstellungswahl uebersetzen; Unbekanntes faellt auf den Standard (dunkel) zurueck. */
export function themeChoice(cookieValue: string | undefined | null): ThemeChoice {
  return cookieValue === "light" || cookieValue === "system" ? cookieValue : DEFAULT_THEME;
}

/** Wert fuer <html data-theme>: immer gesetzt, damit globals.css die passende Palette waehlt. */
export function themeAttribute(cookieValue: string | undefined | null): ThemeChoice {
  return themeChoice(cookieValue);
}

/** Reihenfolge des Umschalters: Dunkel (Marke) -> Hell -> System -> Dunkel. */
export function nextTheme(current: ThemeChoice): ThemeChoice {
  return current === "dark" ? "light" : current === "light" ? "system" : "dark";
}
