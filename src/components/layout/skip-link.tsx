/** Erster fokussierbarer Link der Seite: springt an Kopfzeile und Navigation vorbei zum Inhalt (<main id="main">). */
export function SkipLink({ label, targetId = "main" }: { label: string; targetId?: string }) {
  return (
    <a
      href={`#${targetId}`}
      className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:top-3 focus-visible:left-3 focus-visible:z-[200] focus-visible:rounded-md focus-visible:bg-foreground focus-visible:px-4 focus-visible:py-2.5 focus-visible:text-sm focus-visible:font-medium focus-visible:text-background focus-visible:shadow-lg"
    >
      {label}
    </a>
  );
}
