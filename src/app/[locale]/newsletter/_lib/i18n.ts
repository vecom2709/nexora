import type { Locale } from "@/lib/countries";
import de from "../../../../../messages/de/marketing.json";
import en from "../../../../../messages/en/marketing.json";
import es from "../../../../../messages/es/marketing.json";
import fr from "../../../../../messages/fr/marketing.json";
import it from "../../../../../messages/it/marketing.json";

/**
 * Texte der Newsletter- und Abmeldeseiten (messages/<locale>/marketing.json).
 * Eigener Lader, damit der Namensraum nicht in der Shop-weiten Liste (src/i18n/namespaces.ts) stehen muss;
 * die Client-Komponenten erhalten ihre Texte als Props. Alle fuenf Dateien haben dieselben Schluessel
 * (geprueft in i18n.test.ts).
 */
export type MarketingMessages = typeof it;
export type MarketingSection = keyof MarketingMessages;

export const MARKETING_MESSAGES: Record<Locale, MarketingMessages> = { it, de, en, fr, es };

/** Alle Texte eines Abschnitts als einfaches Objekt. */
export function marketingTexts<S extends MarketingSection>(locale: Locale, section: S): MarketingMessages[S] {
  return MARKETING_MESSAGES[locale][section];
}
