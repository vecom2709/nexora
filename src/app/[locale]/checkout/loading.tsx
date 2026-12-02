import { Container, Skeleton } from "@/components/ui/layout";

/** Ladezustand der Kasse: Formularspalte und Zusammenfassung wie auf der Seite. */
export default function CheckoutLoading() {
  return (
    <Container className="py-section" aria-busy="true">
      <Skeleton className="h-11 w-48" />
      <Skeleton className="mt-3 h-6 w-72 max-w-full" />
      <div className="mt-10 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="flex flex-col gap-8">
          {[0, 1, 2].map((section) => (
            <div key={section} className="flex flex-col gap-5">
              <Skeleton className="h-8 w-56" />
              <Skeleton className="h-11" />
              <Skeleton className="h-11" />
              <div className="grid grid-cols-2 gap-4">
                <Skeleton className="h-11" />
                <Skeleton className="h-11" />
              </div>
            </div>
          ))}
        </div>
        <Skeleton className="h-96 rounded-xl" />
      </div>
    </Container>
  );
}
