"use client";

import { useCallback, useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/lib/ui/action";

export type FormAction<T = void> = (prev: ActionResult<T> | null, formData: FormData) => Promise<ActionResult<T>>;

/**
 * Ruft eine Server Action aus einem Formular auf, ohne dass React das Formular danach zuruecksetzt -
 * bei einem Validierungsfehler bleiben die Eingaben stehen. `pending` an SubmitButton/ConfirmButton weiterreichen.
 */
export function useFormAction<T = void>(action: FormAction<T>, opts: { onSuccess?: (data: T, form: HTMLFormElement) => void } = {}) {
  const [result, setResult] = useState<ActionResult<T> | null>(null);
  const [pending, startTransition] = useTransition();
  const { onSuccess } = opts;

  const onSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = event.currentTarget;
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      const formData = new FormData(form, submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement ? submitter : undefined);
      startTransition(async () => {
        let next: ActionResult<T>;
        try {
          next = await action(null, formData);
        } catch {
          // Verbindung abgebrochen o. Ae.; redirect/notFound der Action laufen nicht hier durch, sondern ueber den Router.
          next = { ok: false, code: "network" };
        }
        setResult(next);
        if (next.ok) onSuccess?.(next.data, form);
      });
    },
    [action, onSuccess],
  );

  return { result, pending, onSubmit };
}
