import { Skeleton } from "@/components/ui/layout";

/** Ladezustand einer Listenseite: Kopf, Filterleiste, Tabellenzeilen. */
export function ListSkeleton({ rows = 8, filters = true }: { rows?: number; filters?: boolean }) {
  return (
    <div role="status" aria-label="Inhalt wird geladen" className="flex flex-col gap-4">
      <div className="mb-2 flex items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <Skeleton className="h-11 w-36" />
      </div>
      {filters ? <Skeleton className="h-20 w-full rounded-xl" /> : null}
      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        <Skeleton className="h-11 w-full rounded-none" />
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex items-center gap-4 border-t border-border px-4 py-3.5">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 flex-1" />
            <Skeleton className="hidden h-4 w-24 sm:block" />
            <Skeleton className="h-4 w-16" />
          </div>
        ))}
      </div>
      <span className="sr-only">Inhalt wird geladen …</span>
    </div>
  );
}

/** Ladezustand einer Detail- oder Formularseite. */
export function DetailSkeleton({ panels = 3 }: { panels?: number }) {
  return (
    <div role="status" aria-label="Inhalt wird geladen" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-7 w-64 max-w-full" />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          {Array.from({ length: panels }, (_, index) => (
            <Skeleton key={index} className="h-48 w-full rounded-xl" />
          ))}
        </div>
        <div className="flex flex-col gap-6">
          <Skeleton className="h-40 w-full rounded-xl" />
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      </div>
      <span className="sr-only">Inhalt wird geladen …</span>
    </div>
  );
}

/** Ladezustand der Uebersicht: Kennzahlen, Diagramm, Aufgaben. */
export function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Übersicht wird geladen" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-10 w-80 max-w-full" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-32 w-full rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-80 w-full rounded-xl" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Skeleton className="h-56 w-full rounded-xl" />
        <Skeleton className="h-56 w-full rounded-xl" />
      </div>
      <span className="sr-only">Übersicht wird geladen …</span>
    </div>
  );
}
