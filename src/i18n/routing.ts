import { defineRouting } from "next-intl/routing";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "@/lib/countries";

/**
 * Sprach-Routing des Shops: /it, /de, /en, /fr, /es - Praefix immer vorhanden.
 * Ohne Praefix entscheidet der Proxy anhand von Sprach-Cookie und Accept-Language (Standard: it).
 */
export const routing = defineRouting({
  locales: SUPPORTED_LOCALES,
  defaultLocale: DEFAULT_LOCALE,
  localePrefix: "always",
  localeDetection: true,
  alternateLinks: true,
});

/** Eigenbezeichnung der Sprachen (bewusst nicht uebersetzt). */
export const LOCALE_NAMES: Record<Locale, string> = {
  it: "Italiano",
  de: "Deutsch",
  en: "English",
  fr: "Français",
  es: "Español",
};

declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
  }
}
