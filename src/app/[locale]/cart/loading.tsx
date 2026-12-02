import { Container, Skeleton } from "@/components/ui/layout";

/** Ladezustand des Warenkorbs: gleiche Aufteilung wie die Seite, damit nichts springt. */
export default function CartLoading() {
  return (
    <Container className="py-section" aria-busy="true">
      <Skeleton className="h-11 w-56" />
      <Skeleton className="mt-3 h-6 w-32" />
      <div className="mt-10 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="divide-y divide-border border-y border-border">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex gap-4 py-6 sm:gap-6">
              <Skeleton className="size-20 rounded-lg sm:size-24" />
              <div className="flex flex-1 flex-col gap-3">
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-9 w-28" />
              </div>
              <Skeleton className="h-5 w-16" />
            </div>
          ))}
        </div>
        <Skeleton className="h-80 rounded-xl" />
      </div>
    </Container>
  );
}
