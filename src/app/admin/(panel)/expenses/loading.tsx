import { PageSkeleton } from "@/components/admin/finance/parts";

export default function ExpensesLoading() {
  return <PageSkeleton rows={10} label="Ausgaben werden geladen" />;
}
