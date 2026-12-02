import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { loadMessages } from "./messages";
import { routing } from "./routing";

/** Konfiguration je Anfrage: Sprache aus dem [locale]-Segment, Texte aus messages/<locale>/*.json. */
export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;

  return {
    locale,
    messages: await loadMessages(locale),
    // Sitz des Haendlers; sorgt fuer identische Datumsausgabe auf Server und Client.
    timeZone: "Europe/Rome",
  };
});
