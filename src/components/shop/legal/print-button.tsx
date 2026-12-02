"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Oeffnet den Druckdialog des Browsers; die Seite bringt eigene Druckstile mit. */
export function PrintButton({ label }: { label: string }) {
  return (
    <Button type="button" variant="outline" size="sm" data-print-hidden onClick={() => window.print()}>
      <Printer aria-hidden="true" className="size-4" />
      {label}
    </Button>
  );
}
