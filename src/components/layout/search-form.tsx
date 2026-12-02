import { Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { cn } from "@/lib/ui/cn";
import { SHOP_ROUTES } from "@/lib/ui/routes";

/**
 * Produktsuche als schlichtes GET-Formular auf /<locale>/search?q=... - funktioniert ohne JavaScript.
 * In Server- und Client-Komponenten verwendbar.
 */
export function SearchForm({ className, id = "site-search" }: { className?: string; id?: string }) {
  const t = useTranslations("nav");
  const locale = useLocale();
  return (
    <form role="search" method="get" action={`/${locale}${SHOP_ROUTES.search}`} className={cn("relative", className)}>
      <label htmlFor={id} className="sr-only">
        {t("search.label")}
      </label>
      <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        id={id}
        type="search"
        name="q"
        required
        maxLength={120}
        autoComplete="off"
        enterKeyHint="search"
        placeholder={t("search.placeholder")}
        className="h-10 w-full rounded-full border border-border bg-surface pr-4 pl-9 text-base text-foreground transition-[border-color] duration-150 placeholder:text-subtle hover:border-border-strong focus-visible:border-ring focus-visible:outline-offset-0 sm:text-sm"
      />
      <button type="submit" className="sr-only">
        {t("search.submit")}
      </button>
    </form>
  );
}
