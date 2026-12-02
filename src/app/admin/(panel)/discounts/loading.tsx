import { ListSkeleton } from "@/components/admin/commerce/skeletons";

export default function Loading() {
  return <ListSkeleton filters={false} rows={5} />;
}
