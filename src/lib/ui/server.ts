import "server-only";
import { cookies } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { THEME_COOKIE } from "./routes";
import { themeAttribute, type ThemeChoice } from "./theme";

/** Darstellungswahl aus dem Cookie: Attributwert fuer <html data-theme> und Auswahl fuer den Umschalter. */
export async function readTheme(): Promise<{ attribute: ThemeChoice; choice: ThemeChoice }> {
  const store = await cookies();
  const choice = themeAttribute(store.get(THEME_COOKIE)?.value);
  return { attribute: choice, choice };
}

/**
 * Laedt Daten fuer ein Layout, ohne dass ein Fehler (Datenbank nicht erreichbar, Modul wirft) die ganze
 * Seite zerstoert: Der Fehler wird geloggt und der Ersatzwert verwendet.
 */
export async function loadOr<T>(label: string, load: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await load();
  } catch (error) {
    unstable_rethrow(error);
    console.error(`[layout] ${label} konnte nicht geladen werden:`, error);
    return fallback;
  }
}
