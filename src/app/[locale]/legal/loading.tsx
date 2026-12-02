import { useTranslations } from "next-intl";
import { Container, Skeleton } from "@/components/ui/layout";

/** Ladezustand der Rechtsseiten: gleiche Aufteilung wie die Seite (Kopf, Inhaltsverzeichnis, Textspalte). */
export default function LegalLoading() {
  const t = useTranslations("legal");
  return (
    <Container className="py-section" aria-busy="true">
      <p role="status" className="sr-only">
        {t("ui.loading")}
      </p>
      <Skeleton className="h-5 w-48" />
      <div className="mt-8 flex flex-col gap-4 border-b border-border pb-10">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-12 w-full max-w-md" />
        <Skeleton className="h-6 w-full max-w-xl" />
        <Skeleton className="mt-2 h-5 w-40" />
      </div>
      <div className="mt-10 grid gap-x-16 gap-y-10 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          {[0, 1, 2, 3, 4, 5].map((row) => (
            <Skeleton key={row} className="h-5 w-full max-w-52" />
          ))}
        </div>
        <div className="flex max-w-prose-wide flex-col gap-10">
          {[0, 1, 2].map((section) => (
            <div key={section} className="flex flex-col gap-3">
              <Skeleton className="h-8 w-2/3" />
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-4/5" />
            </div>
          ))}
        </div>
      </div>
    </Container>
  );
}
