import Image from "next/image";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import {
  ProductTile,
  ProductTileBadges,
  ProductTileBody,
  ProductTileEyebrow,
  ProductTileMedia,
  ProductTileTitle,
  productTileImageClasses,
  productTileLinkClasses,
} from "@/components/ui/product-tile";
import { Skeleton } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/ui/cn";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import type { CatalogProductSummary } from "@/server/contracts";
import { OmnibusPrice, showsReduction } from "./omnibus-price";

/** Bildbreiten des Rasters (2 / 3 / 4 Spalten) fuer next/image. */
export const GRID_IMAGE_SIZES = "(min-width: 1280px) 20rem, (min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw";

export type ProductCardProps = {
  product: CatalogProductSummary;
  /** Ueberschriftenebene des Produktnamens (abhaengig von der umgebenden Abschnittsueberschrift). */
  headingLevel?: "h2" | "h3";
  /** Bild oberhalb der Falz: sofort laden. */
  priority?: boolean;
};

/** Produktkachel: Bild, Marke, Name, Preis. Die ganze Kachel ist ueber den Link im Namen anklickbar. */
export function ProductCard({ product, headingLevel = "h3", priority = false }: ProductCardProps) {
  const t = useTranslations("product");
  const reduced = showsReduction(product.fromPriceCents, product.compareAtCents);

  return (
    <ProductTile framed muted={!product.available}>
      <ProductTileMedia emptyLabel={t("card.noImage")}>
        {product.imageUrl ? (
          <Image
            src={product.imageUrl}
            alt={product.imageAlt ?? product.name}
            fill
            sizes={GRID_IMAGE_SIZES}
            priority={priority}
            className={productTileImageClasses}
          />
        ) : null}
      </ProductTileMedia>
      {!product.available || reduced ? (
        <ProductTileBadges>
          {!product.available ? <Badge tone="neutral">{t("card.unavailable")}</Badge> : null}
          {product.available && reduced ? <Badge tone="accent">{t("card.sale")}</Badge> : null}
        </ProductTileBadges>
      ) : null}
      <ProductTileBody>
        {product.brand ? <ProductTileEyebrow>{product.brand}</ProductTileEyebrow> : null}
        <ProductTileTitle as={headingLevel}>
          <Link href={SHOP_ROUTES.product(product.slug)} className={productTileLinkClasses}>
            {product.name}
          </Link>
        </ProductTileTitle>
        <OmnibusPrice cents={product.fromPriceCents} compareAtCents={product.compareAtCents} className="mt-1 font-display text-lg tracking-tight" />
      </ProductTileBody>
    </ProductTile>
  );
}

const gridClasses = "grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-10 lg:grid-cols-4";

export type ProductGridProps = {
  products: readonly CatalogProductSummary[];
  headingLevel?: "h2" | "h3";
  /** So viele Bilder am Anfang werden sofort geladen (erste Reihe der ersten Liste einer Seite). */
  priorityCount?: number;
  /** Zugaenglicher Name der Liste. */
  label?: string;
  className?: string;
};

export function ProductGrid({ products, headingLevel, priorityCount = 0, label, className }: ProductGridProps) {
  return (
    <ul aria-label={label} className={cn(gridClasses, className)}>
      {products.map((product, index) => (
        <li key={product.id}>
          <ProductCard product={product} headingLevel={headingLevel} priority={index < priorityCount} />
        </li>
      ))}
    </ul>
  );
}

/** Ladezustand eines Produktrasters. */
export function ProductGridSkeleton({ count = 8, className }: { count?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn(gridClasses, className)}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex flex-col gap-3">
          <Skeleton className="aspect-[4/5] w-full rounded-xl" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      ))}
    </div>
  );
}
