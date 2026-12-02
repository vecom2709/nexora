import { PageSkeleton } from "@/components/admin/finance/parts";

export default function TaxesLoading() {
  return <PageSkeleton rows={8} stats={2} label="Steuerzentrum wird geladen / Caricamento del centro fiscale" />;
}
