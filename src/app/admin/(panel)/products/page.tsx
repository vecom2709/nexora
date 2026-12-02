import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ImageOff, Package, Plus, Star } from "lucide-react";
import { z } from "zod";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { FilterForm, ListFooter } from "@/components/admin/commerce/list-parts";
import { categoryOptions } from "@/components/admin/commerce/lib/catalog";
import { formatDate } from "@/components/admin/commerce/lib/dates";
import { firstParam, isHttpsUrl, parsePage } from "@/components/admin/commerce/lib/forms";
import { requirePermissionPage } from "@/components/admin/products/guard";
import { Alert } from "@/components/ui/alert";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatMoney } from "@/lib/money";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { STATUS_META } from "@/lib/ui/status";
import { adminListCategories, adminListProducts, type ProductStatus } from "@/server/catalog";
import { getSettings } from "@/server/settings";
import { listSuppliers } from "@/server/suppliers";

export const metadata: Metadata = { title: "Produkte" };

const PAGE_SIZE = 25;
const STATUSES: readonly ProductStatus[] = ["draft", "active", "archived"];
const money = (cents: number) => formatMoney(cents, "de");
const uuidOrUndefined = (value: string) => (z.uuid().safeParse(value).success ? value : undefined);

export default async function AdminProductsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermissionPage("products.read");
  const params = await searchParams;
  const statusParam = firstParam(params.status);
  const status = (STATUSES as readonly string[]).includes(statusParam) ? (statusParam as ProductStatus) : undefined;
  const supplierId = uuidOrUndefined(firstParam(params.supplier));
  const categoryId = uuidOrUndefined(firstParam(params.category));
  const search = firstParam(params.q).slice(0, 200);
  const page = parsePage(firstParam(params.page));

  // Nacheinander: die eingebettete Datenbank hat nur eine Verbindung.
  const result = await adminListProducts({ status, supplierId, categoryId, search: search || undefined, page, pageSize: PAGE_SIZE });
  const suppliers = await listSuppliers();
  const categories = await adminListCategories();
  const settings = await getSettings();

  const filters = { q: search || undefined, status, supplier: supplierId, category: categoryId };
  const hasFilters = Object.values(filters).some((value) => value !== undefined);
  const newButton = (
    <Link href={`${ADMIN_ROUTES.products}/new`} className={buttonVariants({ variant: "primary" })}>
      <Plus aria-hidden="true" className="size-4" />
      Neues Produkt
    </Link>
  );

  return (
    <>
      <AdminPageHeader title="Produkte" description="Sortiment mit Varianten, Preisen und Bestand." actions={newButton} />

      {firstParam(params.deleted) === "1" ? (
        <Alert tone="success" live className="mb-4">
          Das Produkt wurde gelöscht.
        </Alert>
      ) : null}

      <FilterForm action={ADMIN_ROUTES.products} hasFilters={hasFilters} label="Produkte filtern">
        <Field label="Suche" className="lg:min-w-64 lg:flex-1">
          <Input name="q" type="search" defaultValue={search} placeholder="Name, Marke oder SKU" maxLength={200} />
        </Field>
        <Field label="Status" className="lg:w-44">
          <Select
            name="status"
            defaultValue={status ?? ""}
            placeholder="Alle Status"
            options={STATUSES.map((value) => ({ value, label: STATUS_META.product[value]?.label ?? value }))}
          />
        </Field>
        <Field label="Lieferant" className="lg:w-56">
          <Select
            name="supplier"
            defaultValue={supplierId ?? ""}
            placeholder="Alle Lieferanten"
            options={suppliers.map((supplier) => ({ value: supplier.id, label: supplier.active ? supplier.name : `${supplier.name} (inaktiv)` }))}
          />
        </Field>
        <Field label="Kategorie" className="lg:w-56">
          <Select
            name="category"
            defaultValue={categoryId ?? ""}
            placeholder="Alle Kategorien"
            options={categoryOptions(categories, settings.shop.defaultLocale)}
          />
        </Field>
      </FilterForm>

      {result.total === 0 ? (
        <EmptyState
          icon={<Package />}
          title={hasFilters ? "Kein Produkt passt zu den Filtern" : "Noch keine Produkte"}
          description={
            hasFilters
              ? "Passen Sie die Suche an oder setzen Sie die Filter zurück."
              : "Legen Sie Produkte von Hand an oder übernehmen Sie sie aus dem Feed eines Lieferanten."
          }
          action={hasFilters ? undefined : newButton}
        />
      ) : (
        <Table label="Produkte">
          <TableHeader>
            <TableRow>
              <TableHead>Produkt</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Lieferant</TableHead>
              <TableHead align="right">Varianten</TableHead>
              <TableHead align="right">Bestand</TableHead>
              <TableHead align="right">Preis ab</TableHead>
              <TableHead>Geändert</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((product) => (
              <TableRow key={product.id}>
                <TableCell>
                  <div className="flex min-w-56 items-center gap-3">
                    <span className="relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted text-subtle">
                      {product.imageUrl && isHttpsUrl(product.imageUrl) ? (
                        <Image src={product.imageUrl} alt="" fill sizes="44px" className="object-cover" />
                      ) : (
                        <ImageOff aria-hidden="true" className="size-4" />
                      )}
                    </span>
                    <div className="flex min-w-0 flex-col">
                      <span className="flex items-center gap-1.5">
                        <Link href={`${ADMIN_ROUTES.products}/${product.id}`} className="rounded-xs font-medium text-accent underline-offset-4 hover:underline">
                          {product.name}
                        </Link>
                        {product.featured ? (
                          <>
                            <Star aria-hidden="true" className="size-3.5 shrink-0 fill-current text-warning" />
                            <span className="sr-only">hervorgehoben</span>
                          </>
                        ) : null}
                      </span>
                      <span className="text-muted-foreground">
                        {product.brand ? `${product.brand} · ` : ""}
                        <span className="font-mono text-[0.8125rem]">{product.slug}</span>
                      </span>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <StatusBadge kind="product" status={product.status} />
                </TableCell>
                <TableCell>{product.supplierName ?? <span className="text-muted-foreground">–</span>}</TableCell>
                <TableCell align="right" className="whitespace-nowrap tabular-nums">
                  {product.variantCount === 0 ? (
                    <Badge tone="warning">keine</Badge>
                  ) : product.activeVariantCount === product.variantCount ? (
                    product.variantCount
                  ) : (
                    `${product.activeVariantCount} von ${product.variantCount} aktiv`
                  )}
                </TableCell>
                <TableCell align="right" className="tabular-nums">
                  {product.variantCount === 0 ? "–" : product.totalStock <= 0 ? <Badge tone="danger">{product.totalStock}</Badge> : product.totalStock.toLocaleString("de-DE")}
                </TableCell>
                <TableCell align="right" className="font-medium whitespace-nowrap tabular-nums">
                  {product.minPriceCents === null ? <span className="font-normal text-muted-foreground">–</span> : money(product.minPriceCents)}
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(product.updatedAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <ListFooter
        total={result.total}
        page={result.page}
        pageSize={result.pageSize}
        basePath={ADMIN_ROUTES.products}
        params={filters}
        noun={["Produkt", "Produkte"]}
      />
    </>
  );
}
