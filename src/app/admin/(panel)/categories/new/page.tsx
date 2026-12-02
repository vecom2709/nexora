import type { Metadata } from "next";
import { z } from "zod";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { CategoryForm } from "@/components/admin/commerce/catalog-forms";
import { Panel } from "@/components/admin/commerce/list-parts";
import { categoryOptions } from "@/components/admin/commerce/lib/catalog";
import { firstParam } from "@/components/admin/commerce/lib/forms";
import { requirePermissionPage } from "@/components/admin/products/guard";
import { LOCALE_LABELS } from "@/components/admin/commerce/lib/labels";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { adminListCategories } from "@/server/catalog";
import { getSettings } from "@/server/settings";
import { createCategoryAction } from "../actions";

export const metadata: Metadata = { title: "Neue Kategorie" };

export default async function AdminCategoryNewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermissionPage("products.write");
  const categories = await adminListCategories();
  const settings = await getSettings();
  const defaultLocale = settings.shop.defaultLocale;
  // Vorbelegung der Oberkategorie ueber ?parent=<id> (nur, wenn es die Kategorie gibt).
  const parentParam = firstParam((await searchParams).parent);
  const parentId = z.uuid().safeParse(parentParam).success && categories.some((category) => category.id === parentParam) ? parentParam : "";

  return (
    <>
      <AdminPageHeader
        title="Neue Kategorie"
        breadcrumbs={[{ label: "Kategorien", href: ADMIN_ROUTES.categories }, { label: "Neue Kategorie" }]}
      />
      <Panel title="Kategorie" className="max-w-4xl">
        <CategoryForm
          action={createCategoryAction}
          parentOptions={categoryOptions(categories, defaultLocale)}
          defaultLocaleLabel={LOCALE_LABELS[defaultLocale]}
          cancelHref={ADMIN_ROUTES.categories}
          values={{ id: null, slug: "", parentId, position: "0", imageUrl: "", active: true }}
        />
      </Panel>
    </>
  );
}
