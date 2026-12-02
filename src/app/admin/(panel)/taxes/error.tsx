"use client";

import { SectionError } from "@/components/admin/finance/section-error";

export default function TaxesErrorBoundary({ error, retry }: { error: unknown; retry: () => void }) {
  return <SectionError error={error} retry={retry} title="Steuerzentrum nicht verfügbar / Centro fiscale non disponibile" />;
}
