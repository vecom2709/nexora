"use client";

import type { ReactNode } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/form-buttons";
import { useAdminAction, type FormAction } from "./use-admin-action";

export type ActionButtonProps = Omit<ButtonProps, "type" | "asChild" | "onClick" | "loading" | "title"> & {
  action: FormAction;
  /** Felder, die an die Server Action gesendet werden (IDs werden dort geprueft). */
  fields: Record<string, string>;
  /** Rueckfrage vor dem Ausfuehren (gefaehrliche Aktionen). */
  confirm?: { title: ReactNode; description?: ReactNode; confirmLabel?: string; variant?: ButtonProps["variant"] };
  successMessage?: string;
};

/** Schaltflaeche, die eine Server Action ausloest; Ergebnis als Kurzmeldung, optional mit Rueckfrage. */
export function ActionButton({ action, fields, confirm, successMessage, children, variant = "outline", ...props }: ActionButtonProps) {
  const { pending, run } = useAdminAction(action, { successMessage, toastErrors: true });

  const execute = () => {
    const formData = new FormData();
    for (const [key, value] of Object.entries(fields)) formData.set(key, value);
    run(formData);
  };

  if (confirm) {
    return (
      <ConfirmButton
        title={confirm.title}
        description={confirm.description}
        confirmLabel={confirm.confirmLabel}
        confirmVariant={confirm.variant ?? "danger"}
        onConfirm={execute}
        variant={variant}
        loading={pending}
        {...props}
      >
        {children}
      </ConfirmButton>
    );
  }
  return (
    <Button variant={variant} loading={pending} onClick={execute} {...props}>
      {children}
    </Button>
  );
}
