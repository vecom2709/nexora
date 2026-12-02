"use client";

import { useEffect } from "react";
import { displayDigest, isForbiddenRouteError } from "@/components/admin/control/route-error";
import { Alert, Button } from "@/components/ui";

/** Fehleranzeige fuer error.tsx der Bereiche: verstaendlicher Text, erneuter Versuch, Kennung fuer das Server-Log. */
export function RouteError({ error, retry, area }: { error: unknown; retry: () => void; area: string }) {
  const digest = displayDigest(error);
  const forbidden = isForbiddenRouteError(error);

  useEffect(() => {
    console.error(`[admin] Fehler im Bereich ${area}:`, error);
  }, [area, error]);

  return (
    <div className="mx-auto max-w-prose-wide py-10">
      <Alert
        tone="danger"
        live
        title={forbidden ? `${area}: keine Berechtigung` : `${area} konnte nicht geladen werden`}
        action={
          forbidden ? undefined : (
            <Button variant="outline" size="sm" onClick={() => retry()}>
              Erneut versuchen
            </Button>
          )
        }
      >
        <p>
          {forbidden
            ? "Für diesen Bereich fehlt Ihnen die Berechtigung. Wenden Sie sich an den Eigentümer oder einen Administrator."
            : "Beim Laden der Daten ist ein Fehler aufgetreten. Bitte versuchen Sie es erneut. Besteht der Fehler weiter, hilft das Server-Protokoll."}
        </p>
        {digest ? <p className="mt-2 font-mono text-xs text-muted-foreground">Fehlerkennung: {digest}</p> : null}
      </Alert>
    </div>
  );
}
