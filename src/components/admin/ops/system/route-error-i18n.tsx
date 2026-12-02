"use client";

import { useEffect, useSyncExternalStore } from "react";
import { displayDigest, isForbiddenRouteError } from "@/components/admin/control/route-error";
import { Alert, Button } from "@/components/ui";

/**
 * Fehlergrenze (error.tsx) der zweisprachigen Verwaltungsseiten. Eine Fehlergrenze liegt ausserhalb des
 * Text-Providers der Seite; die Sprache kommt deshalb aus dem Cookie admin_locale (wie die Verwaltung selbst).
 */
const TEXT = {
  de: {
    title: "Dieser Bereich konnte nicht geladen werden",
    forbidden: "Für diesen Bereich fehlt Ihnen die Berechtigung. Wenden Sie sich an den Eigentümer oder einen Administrator.",
    body: "Beim Laden ist ein Fehler aufgetreten. Bitte versuchen Sie es erneut. Besteht der Fehler weiter, steht er im Fehlerprotokoll.",
    retry: "Erneut versuchen",
    digest: "Fehlerkennung",
  },
  it: {
    title: "Impossibile caricare questa sezione",
    forbidden: "Non hai l'autorizzazione per questa sezione. Rivolgiti al titolare o a un amministratore.",
    body: "Si è verificato un errore durante il caricamento. Riprova. Se l'errore persiste, è registrato nel registro errori.",
    retry: "Riprova",
    digest: "Codice errore",
  },
} as const;

function readLocale(): "de" | "it" {
  if (typeof document === "undefined") return "de";
  const match = /(?:^|;\s*)admin_locale=(de|it)\b/.exec(document.cookie);
  return match?.[1] === "it" ? "it" : "de";
}

/** Das Cookie aendert sich waehrend der Anzeige der Fehlergrenze nicht; kein Abonnement noetig. */
function subscribeNothing(): () => void {
  return () => undefined;
}

function info(error: unknown): { digest: string | null; forbidden: boolean } {
  return { digest: displayDigest(error), forbidden: isForbiddenRouteError(error) };
}

export function RouteErrorI18n({ error, retry }: { error: unknown; retry: () => void }) {
  // Cookie lesen ohne Zustand im Effekt; auf dem Server (und beim ersten Rendern) gilt Deutsch.
  const locale = useSyncExternalStore(subscribeNothing, readLocale, () => "de" as const);
  useEffect(() => {
    console.error("[admin] Bereich konnte nicht geladen werden:", error);
  }, [error]);
  const t = TEXT[locale];
  const { digest, forbidden } = info(error);
  return (
    <div className="mx-auto max-w-prose-wide py-10">
      <Alert
        tone="danger"
        live
        title={t.title}
        action={
          // Ohne Berechtigung scheitert jeder weitere Versuch; dann kein "Erneut versuchen".
          forbidden ? undefined : (
            <Button variant="outline" size="sm" onClick={() => retry()}>
              {t.retry}
            </Button>
          )
        }
      >
        <p>{forbidden ? t.forbidden : t.body}</p>
        {digest ? (
          <p className="mt-2 font-mono text-xs text-muted-foreground">
            {t.digest}: {digest}
          </p>
        ) : null}
      </Alert>
    </div>
  );
}
