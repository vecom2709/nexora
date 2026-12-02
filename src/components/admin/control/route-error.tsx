"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Alert, Button, buttonVariants } from "@/components/ui";
import { ADMIN_ROUTES } from "@/lib/ui/routes";

/**
 * Kennung, mit der der Server eine fehlende Berechtigung im digest des Fehlers markiert
 * (src/server/auth/sessions.ts, redirectFor). In einem Produktions-Build ersetzt Next.js die Meldung von
 * Server-Component-Fehlern durch einen allgemeinen Text; nur ein vorher gesetzter digest kommt unveraendert an.
 */
export const FORBIDDEN_DIGEST_PREFIX = "NEXORA_FORBIDDEN";

/**
 * Erkennt fehlende Berechtigung in einer Fehlergrenze: zuerst am digest (gilt auch in Produktion),
 * in der Entwicklung zusaetzlich an der Fehlermeldung.
 */
export function isForbiddenRouteError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { digest, message } = error as { digest?: unknown; message?: unknown };
  if (typeof digest === "string" && digest.startsWith(FORBIDDEN_DIGEST_PREFIX)) return true;
  return typeof message === "string" && /berechtigung|forbidden/i.test(message);
}

/** digest fuer die Anzeige; die Berechtigungs-Kennung selbst ist keine Fehlerkennung fuer das Protokoll. */
export function displayDigest(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const digest = (error as { digest?: unknown }).digest;
  return typeof digest === "string" && digest !== "" ? digest : null;
}

/**
 * Fehlergrenze der Seiten Dashboard, Control Center, Stripe, Bank und Statistik. Fehlergrenzen laufen ohne
 * Uebersetzungs-Provider; die Meldung steht deshalb zweisprachig (Deutsch / Italienisch) da.
 * Fehlende Berechtigung (DomainError "forbidden") wird erkennbar gemeldet.
 */
export function ControlRouteError({ error, retry }: { error: unknown; retry: () => void }) {
  const forbidden = isForbiddenRouteError(error);
  const digest = displayDigest(error);

  useEffect(() => {
    console.error("[admin] Seite konnte nicht geladen werden:", error);
  }, [error]);

  return (
    <div className="mx-auto max-w-prose-wide py-10">
      <Alert
        tone="danger"
        live
        title={forbidden ? "Keine Berechtigung · Autorizzazione mancante" : "Die Seite konnte nicht geladen werden · Impossibile caricare la pagina"}
        action={
          <>
            {!forbidden ? (
              <Button variant="outline" size="sm" onClick={() => retry()}>
                Erneut versuchen · Riprova
              </Button>
            ) : null}
            <Link href={ADMIN_ROUTES.dashboard} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              Zur Übersicht · Panoramica
            </Link>
          </>
        }
      >
        <p lang="de">
          {forbidden ? "Für diese Seite fehlt Ihnen die Berechtigung." : "Beim Laden der Daten ist ein Fehler aufgetreten. Bitte versuchen Sie es erneut."}
        </p>
        <p lang="it" className="mt-1">
          {forbidden ? "Non dispone dell'autorizzazione per questa pagina." : "Si è verificato un errore durante il caricamento dei dati. Riprovi."}
        </p>
        {digest ? <p className="mt-2 font-mono text-xs text-muted-foreground">ID: {digest}</p> : null}
      </Alert>
    </div>
  );
}
