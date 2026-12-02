"use client";

import type { ReactNode } from "react";
import { ActionMessage } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/ui/action";
import { cn } from "@/lib/ui/cn";
import { commerceErrorMessage } from "./lib/labels";

/** Fusszeile eines Verwaltungsformulars: Meldung der Server Action links, Schaltflaechen rechts. */
export function FormFooter({
  result,
  pending,
  submitLabel = "Speichern",
  success = "Gespeichert.",
  extra,
  className,
}: {
  result: ActionResult<unknown> | null;
  pending: boolean;
  submitLabel?: string;
  success?: ReactNode;
  /** Weitere Schaltflaechen (z. B. Abbrechen-Link). */
  extra?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between", className)}>
      <ActionMessage result={result} success={success} translate={commerceErrorMessage} className="sm:max-w-md" />
      <div className="flex flex-wrap items-center gap-3 sm:ml-auto">
        {extra}
        <Button type="submit" loading={pending}>
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}

/** Zweispaltiges Raster fuer Formularfelder (einspaltig auf dem Telefon). */
export function FormGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2", className)}>{children}</div>;
}
