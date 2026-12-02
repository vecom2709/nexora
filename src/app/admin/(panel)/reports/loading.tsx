import { PageSkeleton } from "@/components/admin/finance/parts";

export default function ReportsLoading() {
  return <PageSkeleton rows={8} stats={3} label="Auswertung wird geladen" />;
}
