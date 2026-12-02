import { useTranslations } from "next-intl";
import { Container, Skeleton } from "@/components/ui/layout";
import { ProductGridSkeleton } from "./product-card";

/** Fuer Screenreader: ein einziger Hinweis, dass geladen wird; die Platzhalter selbst sind aria-hidden. */
function LoadingAnnouncement() {
  const common = useTranslations("common");
  return (
    <p role="status" className="sr-only">
      {common("a11y.loading")}
    </p>
  );
}

/**
 * Neutraler Ladezustand fuer src/app/[locale]/loading.tsx. Er greift fuer die Startseite und fuer jede
 * Unterseite ohne eigene loading.tsx - deshalb bewusst ohne seitenspezifische Form.
 */
export function PageSkeleton() {
  return (
    <Container className="flex flex-col gap-6 py-section">
      <LoadingAnnouncement />
      <Skeleton className="h-3 w-28" />
      <Skeleton className="h-12 w-2/3 max-w-xl sm:h-14" />
      <Skeleton className="h-5 w-full max-w-lg" />
      <Skeleton className="h-5 w-4/5 max-w-md" />
      <Skeleton className="mt-6 h-48 w-full rounded-xl" />
    </Container>
  );
}

/** Ladezustand von Kategorie- und Suchseiten: Titel, Werkzeugleiste, Raster. */
export function ListingSkeleton() {
  return (
    <Container className="flex flex-col gap-10 py-8 sm:py-12">
      <LoadingAnnouncement />
      <div className="flex flex-col gap-6">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-11 w-2/3 max-w-md" />
      </div>
      <div className="flex items-center justify-between gap-4 border-b border-border pb-4">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-10 w-64 max-w-[60%] rounded-full" />
      </div>
      <ProductGridSkeleton count={8} />
    </Container>
  );
}

/** Ladezustand der Produktseite: Bild links, Angaben rechts. */
export function ProductSkeleton() {
  return (
    <Container className="flex flex-col gap-10 py-8 sm:py-12">
      <LoadingAnnouncement />
      <Skeleton className="h-4 w-56" />
      <div className="grid gap-8 lg:grid-cols-2 lg:gap-14">
        <Skeleton className="aspect-square w-full rounded-2xl" />
        <div className="flex flex-col gap-6">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-10 w-4/5" />
          <Skeleton className="h-8 w-32" />
          <Skeleton className="h-4 w-52" />
          <div className="flex gap-2">
            <Skeleton className="h-11 w-16" />
            <Skeleton className="h-11 w-16" />
            <Skeleton className="h-11 w-16" />
          </div>
          <div className="flex gap-3">
            <Skeleton className="h-12 w-32" />
            <Skeleton className="h-12 flex-1" />
          </div>
        </div>
      </div>
    </Container>
  );
}
