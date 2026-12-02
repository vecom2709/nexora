import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDown, ArrowUp, CornerDownRight, FolderTree, Plus } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { ActionButton } from "@/components/admin/commerce/action-button";
import { displayName, flattenCategoryTree } from "@/components/admin/commerce/lib/catalog";
import { firstParam, hrefWithParams } from "@/components/admin/commerce/lib/forms";
import { requirePermissionPage } from "@/components/admin/products/guard";
import { TranslationCount } from "@/components/admin/commerce/locale-tabs";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { adminListCategories } from "@/server/catalog";
import { getSettings } from "@/server/settings";
import { moveCategoryAction } from "./actions";

export const metadata: Metadata = { title: "Kategorien" };

export default async function AdminCategoriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermissionPage("products.read");
  const params = await searchParams;
  const categories = await adminListCategories();
  const settings = await getSettings();
  const defaultLocale = settings.shop.defaultLocale;
  const nodes = flattenCategoryTree(categories);
  const newButton = (
    <Link href={`${ADMIN_ROUTES.categories}/new`} className={buttonVariants({ variant: "primary" })}>
      <Plus aria-hidden="true" className="size-4" />
      Neue Kategorie
    </Link>
  );

  return (
    <>
      <AdminPageHeader
        title="Kategorien"
        description="Kategoriebaum des Shops. Die Reihenfolge innerhalb einer Ebene bestimmt die Reihenfolge in der Navigation."
        actions={categories.length > 0 ? newButton : undefined}
      />

      <div className="flex flex-col gap-4">
        {firstParam(params.deleted) === "1" ? (
          <Alert tone="success" live>
            Die Kategorie wurde gelöscht.
          </Alert>
        ) : null}

        {nodes.length === 0 ? (
          <EmptyState
            icon={<FolderTree />}
            title="Noch keine Kategorien"
            description="Kategorien gliedern das Sortiment und erscheinen in der Navigation des Shops."
            action={newButton}
          />
        ) : (
          <Table label="Kategorien">
            <TableHeader>
              <TableRow>
                <TableHead>Kategorie</TableHead>
                <TableHead>Slug</TableHead>
                <TableHead align="right">Produkte</TableHead>
                <TableHead>Sprachen</TableHead>
                <TableHead>Status</TableHead>
                <TableHead align="right">Reihenfolge</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {nodes.map(({ category, depth, index, siblingCount }) => {
                const name = displayName(category, defaultLocale);
                return (
                  <TableRow key={category.id}>
                    <TableCell>
                      <span className="flex items-center gap-2" style={{ paddingInlineStart: `${depth * 1.5}rem` }}>
                        {depth > 0 ? <CornerDownRight aria-hidden="true" className="size-4 shrink-0 text-subtle" /> : null}
                        <Link href={`${ADMIN_ROUTES.categories}/${category.id}`} className="rounded-xs font-medium text-accent underline-offset-4 hover:underline">
                          {name}
                        </Link>
                        {depth > 0 ? <span className="sr-only">(Ebene {depth + 1})</span> : null}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-[0.8125rem] text-muted-foreground">{category.slug}</TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {category.productCount > 0 ? (
                        <Link
                          href={hrefWithParams(ADMIN_ROUTES.products, { category: category.id })}
                          className="rounded-xs text-accent underline-offset-4 hover:underline"
                          aria-label={`${category.productCount} Produkte in ${name} anzeigen`}
                        >
                          {category.productCount}
                        </Link>
                      ) : (
                        0
                      )}
                    </TableCell>
                    <TableCell>
                      <TranslationCount present={category.translations.filter((t) => t.name.trim() !== "").length} />
                    </TableCell>
                    <TableCell>
                      <Badge tone={category.active ? "success" : "neutral"} dot>
                        {category.active ? "Aktiv" : "Inaktiv"}
                      </Badge>
                    </TableCell>
                    <TableCell align="right">
                      <span className="inline-flex gap-1">
                        <ActionButton
                          action={moveCategoryAction}
                          fields={{ id: category.id, direction: "up" }}
                          variant="ghost"
                          size="icon"
                          disabled={index === 0}
                          aria-label={`${name} nach oben verschieben`}
                        >
                          <ArrowUp aria-hidden="true" className="size-4" />
                        </ActionButton>
                        <ActionButton
                          action={moveCategoryAction}
                          fields={{ id: category.id, direction: "down" }}
                          variant="ghost"
                          size="icon"
                          disabled={index >= siblingCount - 1}
                          aria-label={`${name} nach unten verschieben`}
                        >
                          <ArrowDown aria-hidden="true" className="size-4" />
                        </ActionButton>
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>
    </>
  );
}
