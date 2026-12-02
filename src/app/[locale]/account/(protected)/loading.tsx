import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/layout";

/** Ladezustand der Kontoseiten (innerhalb des Konto-Rahmens). */
export default function AccountLoading() {
  const tc = useTranslations("common");
  return (
    <div className="flex flex-col gap-8">
      <p role="status" className="sr-only">
        {tc("a11y.loading")}
      </p>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-10 w-2/3 max-w-sm" />
        <Skeleton className="h-5 w-full max-w-lg" />
      </div>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Skeleton className="h-36 rounded-xl" />
        <Skeleton className="h-36 rounded-xl" />
      </div>
      <Skeleton className="h-56 w-full rounded-xl" />
    </div>
  );
}
