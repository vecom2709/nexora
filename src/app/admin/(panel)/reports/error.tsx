"use client";

import { SectionError } from "@/components/admin/finance/section-error";

export default function SectionErrorBoundary({ error, retry }: { error: unknown; retry: () => void }) {
  return <SectionError error={error} retry={retry} title="Die Auswertungen konnten nicht geladen werden" />;
}
