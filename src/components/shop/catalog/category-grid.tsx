import Image from "next/image";
import { ArrowRight } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/ui/cn";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import type { CatalogCategory } from "@/server/contracts";

export type CategoryGridProps = {
  categories: readonly Pick<CatalogCategory, "id" | "slug" | "name" | "description" | "imageUrl">[];
  headingLevel?: "h2" | "h3";
  label?: string;
  className?: string;
};

/** Kategorien als Kacheln: mit Bild, wenn eines hinterlegt ist, sonst als ruhige Textkachel. */
export function CategoryGrid({ categories, headingLevel: Heading = "h3", label, className }: CategoryGridProps) {
  return (
    <ul aria-label={label} className={cn("grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3", className)}>
      {categories.map((category) => (
        <li key={category.id}>
          <article className="group relative flex h-full flex-col overflow-hidden rounded-xl border border-border bg-surface transition-[border-color,box-shadow] duration-200 ease-out-soft hover:border-border-strong hover:shadow-md">
            {category.imageUrl ? (
              <div className="relative aspect-[16/9] overflow-hidden bg-muted">
                <Image
                  src={category.imageUrl}
                  alt=""
                  fill
                  sizes="(min-width: 1024px) 26rem, (min-width: 640px) 50vw, 100vw"
                  className="object-cover transition-transform duration-500 ease-out-soft group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                />
              </div>
            ) : null}
            <div className="flex flex-1 items-start justify-between gap-4 p-5 sm:p-6">
              <div className="flex min-w-0 flex-col gap-1.5">
                <Heading className="font-display text-xl font-medium tracking-display text-foreground">
                  <Link href={SHOP_ROUTES.category(category.slug)} className="rounded-xs after:absolute after:inset-0 after:rounded-xl">
                    {category.name}
                  </Link>
                </Heading>
                {category.description ? <p className="line-clamp-2 text-sm text-muted-foreground">{category.description}</p> : null}
              </div>
              <ArrowRight
                aria-hidden="true"
                className="mt-1 size-5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out-soft group-hover:translate-x-1 group-hover:text-accent motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
              />
            </div>
          </article>
        </li>
      ))}
    </ul>
  );
}
