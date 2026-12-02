"use client";

import { useCallback, useState, useTransition, type FormEvent } from "react";
import { unstable_rethrow } from "next/navigation";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/ui/action";
import { commerceErrorMessage } from "./lib/labels";

/** Signatur aller Server Actions der Verwaltung (passt auch zu useActionState). */
export type FormAction<T = unknown> = (previous: ActionResult<T> | null, formData: FormData) => Promise<ActionResult<T>>;

export type UseAdminActionOptions<T> = {
  /** Kurzmeldung (Toast) nach Erfolg. */
  successMessage?: string;
  /** Fehler zusaetzlich als Toast zeigen (fuer Schaltflaechen ohne eigenes Formular). */
  toastErrors?: boolean;
  /** Formular nach Erfolg leeren (z. B. "Bild hinzufuegen"). */
  resetOnSuccess?: boolean;
  onSuccess?: (data: T) => void;
};

/**
 * Fuehrt eine Server Action aus, ohne dass das Formular bei einem Fehler seine Eingaben verliert
 * (React setzt Formulare mit action={...} nach jedem Absenden zurueck). Liefert Ergebnis, Ladezustand
 * und Feldfehler.
 */
export function useAdminAction<T = unknown>(action: FormAction<T>, options: UseAdminActionOptions<T> = {}) {
  const [result, setResult] = useState<ActionResult<T> | null>(null);
  const [pending, startTransition] = useTransition();
  const { toast } = useToast();
  const { successMessage, toastErrors, resetOnSuccess, onSuccess } = options;

  const run = useCallback(
    (formData: FormData, form?: HTMLFormElement) => {
      startTransition(async () => {
        let next: ActionResult<T>;
        try {
          next = await action(null, formData);
        } catch (error) {
          // Weiterleitungen (redirect) von Next unveraendert durchreichen.
          unstable_rethrow(error);
          next = { ok: false, code: "network" };
        }
        setResult(next);
        if (next.ok) {
          if (successMessage) toast({ title: successMessage, tone: "success" });
          if (resetOnSuccess) form?.reset();
          onSuccess?.(next.data);
        } else if (toastErrors) {
          const formErrors = next.fieldErrors ? Object.values(next.fieldErrors).flat() : [];
          toast({ title: formErrors[0] ?? commerceErrorMessage(next.code, next.message), tone: "danger" });
        }
      });
    },
    [action, successMessage, toastErrors, resetOnSuccess, onSuccess, toast],
  );

  const onSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = event.currentTarget;
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      const formData = new FormData(form, submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement ? submitter : undefined);
      run(formData, form);
    },
    [run],
  );

  /** Erste Fehlermeldung eines Feldes. */
  const error = (field: string): string | undefined => (result && !result.ok ? result.fieldErrors?.[field]?.[0] : undefined);

  return { result, pending, run, onSubmit, error };
}
