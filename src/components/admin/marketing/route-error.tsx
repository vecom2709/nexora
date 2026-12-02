"use client";

import { useEffect, useSyncExternalStore } from "react";
import { displayDigest, isForbiddenRouteError } from "@/components/admin/control/route-error";
import { Alert, Button } from "@/components/ui";

/**
 * Fehlergrenze (error.tsx) der Marketing-Seiten. Sie liegt ausserhalb des Text-Providers der Seite;
 * die Sprache kommt deshalb aus dem Cookie admin_locale.
 */
const TEXT = {
  de: {
    title: "Der Marketing-Bereich konnte nicht geladen werden",
    forbidden: "Für diesen Bereich fehlt Ihnen die Berechtigung (Marketing bzw. Einstellungen). Wenden Sie sich an den Eigentümer oder einen Administrator.",
    body: "Beim Laden ist ein Fehler aufgetreten. Bitte versuchen Sie es erneut. Besteht der Fehler weiter, enthält das Fehlerprotokoll die Einzelheiten.",
    retry: "Erneut versuchen",
    digest: "Fehlerkennung",
  },
  it: {
    title: "Impossibile caricare l'area Marketing",
    forbidden: "Non hai l'autorizzazione per questa area (marketing o impostazioni). Rivolgiti al titolare o a un amministratore.",
    body: "Si è verificato un errore durante il caricamento. Riprova. Se l'errore persiste, i dettagli sono nel registro errori.",
    retry: "Riprova",
    digest: "Codice errore",
  },
} as const;

function readLocale(): "de" | "it" {
  if (typeof document === "undefined") return "de";
  return /(?:^|;\s*)admin_locale=it\b/.test(document.cookie) ? "it" : "de";
}

function noopSubscribe(): () => void {
  return () => {};
}

export function MarketingRouteError({ error, retry }: { error: unknown; retry: () => void }) {
  const locale = useSyncExternalStore(noopSubscribe, readLocale, () => "de" as const);
  useEffect(() => {
    console.error("[admin/marketing] Seite konnte nicht geladen werden:", error);
  }, [error]);
  const t = TEXT[locale];
  const digest = displayDigest(error);
  const forbidden = isForbiddenRouteError(error);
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
