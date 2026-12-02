import { DEFAULT_LOCALE, SUPPORTED_LOCALES, isLocale, type Locale } from "@/lib/countries";

/** "/de/product/x" -> "/product/x", "/de" -> "/". Pfade ohne Sprachpraefix bleiben unveraendert. */
export function stripLocale(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  const first = segments[0];
  if (first && isLocale(first)) segments.shift();
  return `/${segments.join("/")}`;
}

/** Sprache aus dem ersten Pfadsegment (oder null). */
export function localeFromPathname(pathname: string): Locale | null {
  const first = pathname.split("/").filter(Boolean)[0];
  return first && isLocale(first) ? first : null;
}

export function localizedPath(pathname: string, locale: Locale): string {
  const rest = stripLocale(pathname);
  return rest === "/" ? `/${locale}` : `/${locale}${rest}`;
}

/**
 * hreflang-Alternates fuer `metadata.alternates`. `pathname` mit oder ohne Sprachpraefix.
 * Die Pfade sind relativ; `metadataBase` (im Sprach-Layout gesetzt) macht daraus absolute URLs.
 */
export function localeAlternates(pathname: string, locale: Locale): { canonical: string; languages: Record<string, string> } {
  const languages: Record<string, string> = {};
  for (const l of SUPPORTED_LOCALES) languages[l] = localizedPath(pathname, l);
  languages["x-default"] = localizedPath(pathname, DEFAULT_LOCALE);
  return { canonical: localizedPath(pathname, locale), languages };
}

/** Beste unterstuetzte Sprache aus einem Accept-Language-Header (Standard: Italienisch). */
export function pickLocale(acceptLanguage: string | null | undefined): Locale {
  if (!acceptLanguage) return DEFAULT_LOCALE;
  const ranked = acceptLanguage
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const qParam = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const q = qParam ? Number(qParam.slice(2)) : 1;
      return { lang: tag.trim().toLowerCase().split("-")[0] ?? "", q: Number.isFinite(q) ? q : 0, index };
    })
    .filter((entry) => entry.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const entry of ranked) {
    if (isLocale(entry.lang)) return entry.lang;
  }
  return DEFAULT_LOCALE;
}
