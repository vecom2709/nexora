import { ListPageSkeleton } from "@/components/admin/ops/page-parts";

export default function SectionLoading() {
  return <ListPageSkeleton withFilter={false} withStats />;
}
