import { Container, Skeleton } from "@/components/ui/layout";

/** Ladezustand der Bestellseite: gleiche Aufteilung wie die Seite, damit nichts springt. */
export default function OrderLoading() {
  return (
    <Container className="py-section" aria-busy="true">
      <Skeleton className="h-4 w-28" />
      <Skeleton className="mt-4 h-12 w-80 max-w-full" />
      <Skeleton className="mt-4 h-6 w-48" />
      <Skeleton className="mt-10 h-24 rounded-xl" />
      <div className="mt-10 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="flex flex-col gap-4">
          <Skeleton className="h-8 w-40" />
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-20" />
          ))}
          <Skeleton className="mt-6 h-8 w-48" />
          <Skeleton className="h-24" />
        </div>
        <div className="flex flex-col gap-6">
          <Skeleton className="h-64 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      </div>
    </Container>
  );
}
