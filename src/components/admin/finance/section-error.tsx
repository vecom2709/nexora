"use client";

import { useEffect } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

function digestOf(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "digest" in error) {
    const digest = (error as { digest?: unknown }).digest;
    return typeof digest === "string" && digest.length > 0 ? digest : null;
  }
  return null;
}

/** Fehlerzustand eines Verwaltungsbereichs: Navigation bleibt stehen, der Inhalt bietet "Erneut versuchen". */
export function SectionError({ error, retry, title }: { error: unknown; retry: () => void; title: string }) {
  const digest = digestOf(error);

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <Alert
      tone="danger"
      live
      title={title}
      action={
        <Button size="sm" variant="outline" onClick={() => retry()}>
          Erneut versuchen
        </Button>
      }
    >
      <p>Die Daten konnten nicht geladen werden. Es wurde nichts geändert.</p>
      {digest ? <p className="mt-1 font-mono text-xs text-subtle">Fehlerkennung: {digest}</p> : null}
    </Alert>
  );
}
