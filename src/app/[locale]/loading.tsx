import { PageSkeleton } from "@/components/shop/catalog/skeletons";

/** Ladezustand der Startseite; greift auch fuer Unterseiten ohne eigene loading.tsx und ist deshalb neutral gehalten. */
export default function Loading() {
  return <PageSkeleton />;
}
