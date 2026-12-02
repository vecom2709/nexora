import type { Metadata } from "next";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { ProductBaseForm } from "@/components/admin/commerce/catalog-forms";
import { Panel } from "@/components/admin/commerce/list-parts";
import { categoryOptions } from "@/components/admin/commerce/lib/catalog";
import { requirePermissionPage } from "@/components/admin/products/guard";
import { LOCALE_LABELS } from "@/components/admin/commerce/lib/labels";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { adminListCategories } from "@/server/catalog";
import { getSettings } from "@/server/settings";
import { listSuppliers } from "@/server/suppliers";
import { createProductAction } from "../actions";

export const metadata: Metadata = { title: "Neues Produkt" };

export default async function AdminProductNewPage() {
  await requirePermissionPage("products.write");
  const categories = await adminListCategories();
  const suppliers = await listSuppliers();
  const settings = await getSettings();
  const defaultLocale = settings.shop.defaultLocale;

  return (
    <>
      <AdminPageHeader
        title="Neues Produkt"
        description="Das Produkt wird als Entwurf angelegt. Varianten, Bilder und Übersetzungen folgen im nächsten Schritt; sichtbar wird es erst nach dem Aktivieren."
        breadcrumbs={[{ label: "Produkte", href: ADMIN_ROUTES.products }, { label: "Neues Produkt" }]}
      />
      <Panel title="Stammdaten" className="max-w-4xl">
        <ProductBaseForm
          action={createProductAction}
          categoryOptions={categoryOptions(categories, defaultLocale)}
          supplierOptions={suppliers.filter((supplier) => supplier.active).map((supplier) => ({ value: supplier.id, label: supplier.name }))}
          defaultLocaleLabel={LOCALE_LABELS[defaultLocale]}
          cancelHref={ADMIN_ROUTES.products}
          values={{ id: null, slug: "", brand: "", categoryId: "", supplierId: "", vatClass: "standard", hsCode: "", originCountry: "", featured: false }}
        />
      </Panel>
    </>
  );
}
