import { PageSkeleton } from "@/components/admin/finance/parts";

export default function InvoicesLoading() {
  return <PageSkeleton rows={10} label="Rechnungen werden geladen" />;
}
