"use client";

import { startTransition, useActionState, useCallback, useState, type FormEvent, type Ref } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input, type InputProps } from "@/components/ui/input";
import { fieldError, type ActionResult } from "@/lib/ui/action";
import { cn } from "@/lib/ui/cn";
import { isValidationKey } from "./validation-keys";

type Action<T> = (previous: ActionResult<T> | null, formData: FormData) => Promise<ActionResult<T>>;

/**
 * useActionState fuer die Formulare dieses Bereichs. Mit JavaScript wird die Action ueber onSubmit ausgeloest,
 * damit die Eingaben bei einem Fehler stehen bleiben (ein reines <form action> setzt das Formular zurueck);
 * ohne JavaScript greift `action` als normales Formularziel.
 */
export function useFormAction<T>(action: Action<T>) {
  const [state, dispatch, pending] = useActionState(action, null);
  const onSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const formData = new FormData(event.currentTarget);
      startTransition(() => dispatch(formData));
    },
    [dispatch],
  );
  return { state, pending, formProps: { action: dispatch, onSubmit, noValidate: true } };
}

/** Uebersetzt den Feldfehler-Schluessel einer Action (Namensraum "auth", validation.<key>). */
export function useFieldErrors(state: ActionResult<unknown> | null): (name: string) => string | undefined {
  const ta = useTranslations("auth");
  return useCallback(
    (name: string) => {
      const key = fieldError(state, name);
      if (!key) return undefined;
      return isValidationKey(key) ? ta(`validation.${key}`) : ta("validation.invalid");
    },
    [state, ta],
  );
}

export type PasswordInputProps = Omit<InputProps, "type"> & { ref?: Ref<HTMLInputElement> };

/** Passwortfeld mit Umschalter "anzeigen/verbergen". Field setzt id und ARIA-Attribute auf das eigentliche Eingabefeld. */
export function PasswordInput({ className, ...props }: PasswordInputProps) {
  const ta = useTranslations("auth");
  const [visible, setVisible] = useState(false);
  return (
    <span className="relative block">
      <Input {...props} type={visible ? "text" : "password"} className={cn("pr-12", className)} />
      <button
        type="button"
        onClick={() => setVisible((value) => !value)}
        aria-pressed={visible}
        aria-label={visible ? ta("fields.hidePassword") : ta("fields.showPassword")}
        className="absolute top-1/2 right-1 flex size-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
      >
        {visible ? <EyeOff aria-hidden="true" className="size-4.5" /> : <Eye aria-hidden="true" className="size-4.5" />}
      </button>
    </span>
  );
}
