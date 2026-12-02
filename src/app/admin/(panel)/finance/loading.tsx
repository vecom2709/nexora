import { PageSkeleton } from "@/components/admin/finance/parts";

export default function FinanceLoading() {
  return <PageSkeleton rows={8} stats={4} label="Finanzdaten werden geladen" />;
}
