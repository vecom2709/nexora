"use client";

import { useEffect, useSyncExternalStore } from "react";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/lib/countries";
import "@fontsource-variable/manrope";
import "@fontsource-variable/space-grotesk";
import "./globals.css";

/**
 * Letzte Fehlergrenze: ersetzt das Wurzel-Layout, wenn dieses selbst scheitert. Hier stehen weder
 * next-intl noch Einstellungen zur Verfuegung - deshalb liegen die wenigen Texte direkt in der Datei.
 */
const TEXTS: Record<Locale, { title: string; text: string; retry: string; home: string }> = {
  it: {
    title: "Si è verificato un problema",
    text: "Non è stato possibile caricare la pagina. Riprovare tra qualche istante.",
    retry: "Riprova",
    home: "Torna alla home",
  },
  de: {
    title: "Etwas ist schiefgelaufen",
    text: "Die Seite konnte nicht geladen werden. Bitte versuchen Sie es in einem Moment erneut.",
    retry: "Erneut versuchen",
    home: "Zur Startseite",
  },
  en: {
    title: "Something went wrong",
    text: "The page could not be loaded. Please try again in a moment.",
    retry: "Try again",
    home: "Back to homepage",
  },
  fr: {
    title: "Une erreur est survenue",
    text: "La page n’a pas pu être chargée. Veuillez réessayer dans un instant.",
    retry: "Réessayer",
    home: "Retour à l’accueil",
  },
  es: {
    title: "Se ha producido un error",
    text: "No se ha podido cargar la página. Inténtelo de nuevo en unos instantes.",
    retry: "Reintentar",
    home: "Volver al inicio",
  },
};

const noopSubscribe = () => () => {};

/** Sprache und Bereich aus der Adresse: /de/... -> Deutsch, /admin/... -> Deutsch, sonst Standardsprache. */
function readPathname(): string {
  return window.location.pathname;
}

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const pathname = useSyncExternalStore(noopSubscribe, readPathname, () => "/");
  const first = pathname.split("/").filter(Boolean)[0] ?? "";
  const isAdmin = first === "admin";
  const locale: Locale = isAdmin ? "de" : isLocale(first) ? first : DEFAULT_LOCALE;
  const texts = TEXTS[locale];

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang={locale}>
      <body>
        <title>{texts.title}</title>
        <main className="mx-auto flex min-h-dvh max-w-prose-wide flex-col items-center justify-center gap-6 px-gutter py-section text-center">
          <h1 className="font-display text-4xl font-medium tracking-display text-foreground">{texts.title}</h1>
          <p role="alert" className="max-w-md text-lg text-muted-foreground">
            {texts.text}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => retry()}
              className="inline-flex h-12 items-center justify-center rounded-md bg-accent px-7 text-base font-medium text-accent-foreground transition-colors duration-150 hover:bg-accent-hover"
            >
              {texts.retry}
            </button>
            <a
              href={isAdmin ? "/admin" : `/${locale}`}
              className="inline-flex h-12 items-center justify-center rounded-md border border-border-strong px-7 text-base font-medium text-foreground transition-colors duration-150 hover:bg-muted"
            >
              {isAdmin ? "Zur Übersicht" : texts.home}
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
