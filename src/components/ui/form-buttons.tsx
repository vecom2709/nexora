"use client";

import { useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button, type ButtonProps } from "./button";
import { Dialog } from "./dialog";

export type SubmitButtonProps = Omit<ButtonProps, "type" | "asChild" | "loading"> & {
  /** Zusaetzlich zum Formularstatus als "laedt" anzeigen (z. B. bei useTransition). */
  pending?: boolean;
};

/** Absende-Button, der waehrend der Server Action des umgebenden <form> gesperrt ist und eine Ladeanzeige zeigt. */
export function SubmitButton({ pending = false, children, ...props }: SubmitButtonProps) {
  const status = useFormStatus();
  return (
    <Button type="submit" loading={status.pending || pending} {...props}>
      {children}
    </Button>
  );
}

export type ConfirmButtonProps = Omit<ButtonProps, "type" | "asChild" | "onClick" | "title"> & {
  /** Frage im Dialog, z. B. "Bestellung stornieren?". */
  title: ReactNode;
  /** Was passiert und ob es umkehrbar ist. */
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Aussehen des Bestaetigen-Buttons; Standard "danger". */
  confirmVariant?: ButtonProps["variant"];
  /**
   * Aktion nach der Bestaetigung. Ohne Angabe wird das umgebende <form> abgeschickt
   * (name/value/formAction des Buttons gehen mit).
   */
  onConfirm?: () => void | Promise<void>;
  closeLabel?: string;
};

/**
 * Button fuer gefaehrliche Aktionen: fragt in einem Dialog nach, bevor geloescht, storniert oder erstattet wird.
 * Innerhalb eines Formulars loest die Bestaetigung das Absenden aus, sonst ruft sie onConfirm auf.
 */
export function ConfirmButton({
  title,
  description,
  confirmLabel = "Bestätigen",
  cancelLabel = "Abbrechen",
  confirmVariant = "danger",
  onConfirm,
  closeLabel,
  children,
  variant = "outline",
  name,
  value,
  formAction,
  loading,
  ...props
}: ConfirmButtonProps) {
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const submitRef = useRef<HTMLButtonElement | null>(null);
  const status = useFormStatus();

  const confirm = async () => {
    if (onConfirm) {
      setWorking(true);
      try {
        await onConfirm();
      } finally {
        setWorking(false);
        setOpen(false);
      }
      return;
    }
    setOpen(false);
    const submitter = submitRef.current;
    submitter?.form?.requestSubmit(submitter);
  };

  return (
    <>
      <Button type="button" variant={variant} loading={loading || (!onConfirm && status.pending)} onClick={() => setOpen(true)} {...props}>
        {children}
      </Button>
      {/* Unsichtbarer echter Absender, damit name/value/formAction im Formular ankommen. */}
      {onConfirm ? null : (
        <button ref={submitRef} type="submit" name={name} value={value} formAction={formAction} hidden tabIndex={-1} aria-hidden="true" />
      )}
      <Dialog
        open={open}
        onClose={() => {
          if (!working) setOpen(false);
        }}
        title={title}
        description={description}
        size="sm"
        closeLabel={closeLabel}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={working}>
              {cancelLabel}
            </Button>
            <Button variant={confirmVariant} onClick={confirm} loading={working}>
              {confirmLabel}
            </Button>
          </>
        }
      />
    </>
  );
}
