import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { z } from "zod";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { ActionButton } from "@/components/admin/commerce/action-button";
import { CategoryForm, TranslationForm } from "@/components/admin/commerce/catalog-forms";
import { Panel } from "@/components/admin/commerce/list-parts";
import { categoryOptions, descendantIds, displayName } from "@/components/admin/commerce/lib/catalog";
import { formatDateTime } from "@/components/admin/commerce/lib/dates";
import { firstParam, hrefWithParams } from "@/components/admin/commerce/lib/forms";
import { requirePermissionPage } from "@/components/admin/products/guard";
import { LOCALE_LABELS } from "@/components/admin/commerce/lib/labels";
import { LocaleTabs } from "@/components/admin/commerce/locale-tabs";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-display";
import { isLocale, SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { adminListCategories } from "@/server/catalog";
import { getSettings } from "@/server/settings";
import { deleteCategoryAction, saveCategoryTranslationAction, updateCategoryAction } from "../actions";
import { can } from "@/lib/permissions";

export const metadata: Metadata = { title: "Kategorie" };

export default async function AdminCategoryEditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePermissionPage("products.read");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const categories = await adminListCategories();
  const category = categories.find((row) => row.id === id);
  if (!category) notFound();
  const settings = await getSettings();
  const defaultLocale = settings.shop.defaultLocale;
  const query = await searchParams;

  const langParam = firstParam(query.lang);
  const lang: Locale = isLocale(langParam) ? langParam : defaultLocale;
  const basePath = `${ADMIN_ROUTES.categories}/${category.id}`;
  const name = displayName(category, defaultLocale);
  const translation = category.translations.find((t) => t.locale === lang);
  const children = categories.filter((row) => row.parentId === category.id);
  const hrefFor = Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, hrefWithParams(basePath, { lang: locale })])) as Record<Locale, string>;

  return (
    <>
      <AdminPageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {name}
            <Badge tone={category.active ? "success" : "neutral"} dot>
              {category.active ? "Aktiv" : "Inaktiv"}
            </Badge>
          </span>
        }
        description={`Angelegt am ${formatDateTime(category.createdAt)}`}
        breadcrumbs={[{ label: "Kategorien", href: ADMIN_ROUTES.categories }, { label: name }]}
        actions={
          <Link href={hrefWithParams(`${ADMIN_ROUTES.categories}/new`, { parent: category.id })} className={buttonVariants({ variant: "outline" })}>
            <Plus aria-hidden="true" className="size-4" />
            Unterkategorie
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          {firstParam(query.created) === "1" ? (
            <Alert tone="success" live title="Die Kategorie wurde angelegt">
              Ergänzen Sie jetzt die Übersetzungen für die übrigen Sprachen.
            </Alert>
          ) : null}

          <Panel title="Stammdaten">
            <CategoryForm
              action={updateCategoryAction}
              parentOptions={categoryOptions(categories, defaultLocale, descendantIds(categories, category.id))}
              defaultLocaleLabel={LOCALE_LABELS[defaultLocale]}
              cancelHref={ADMIN_ROUTES.categories}
              values={{
                id: category.id,
                slug: category.slug,
                parentId: category.parentId ?? "",
                position: String(category.position),
                imageUrl: category.imageUrl ?? "",
                active: category.active,
              }}
            />
          </Panel>

          <Panel title="Übersetzungen" description="Fehlt eine Sprache, zeigt der Shop dort den Namen der Standardsprache.">
            <LocaleTabs
              active={lang}
              hrefFor={hrefFor}
              present={category.translations.filter((t) => t.name.trim() !== "").map((t) => t.locale)}
              defaultLocale={defaultLocale}
            />
            <TranslationForm
              key={lang}
              action={saveCategoryTranslationAction}
              entityId={category.id}
              entityField="id"
              kind="category"
              localeLabel={LOCALE_LABELS[lang]}
              lang={lang}
              values={{ locale: lang, name: translation?.name ?? "", description: translation?.description ?? "" }}
            />
          </Panel>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Panel title="Verwendung">
            <DataList
              items={[
                {
                  label: "Produkte",
                  value:
                    category.productCount > 0 ? (
                      <Link
                        href={hrefWithParams(ADMIN_ROUTES.products, { category: category.id })}
                        className="rounded-xs text-accent underline-offset-4 hover:underline"
                      >
                        {category.productCount} anzeigen
                      </Link>
                    ) : (
                      "0"
                    ),
                },
                { label: "Unterkategorien", value: String(children.length) },
              ]}
            />
            {children.length > 0 ? (
              <ul className="mt-4 flex flex-col gap-1.5 border-t border-border pt-4 text-sm">
                {children.map((child) => (
                  <li key={child.id}>
                    <Link href={`${ADMIN_ROUTES.categories}/${child.id}`} className="rounded-xs font-medium text-accent underline-offset-4 hover:underline">
                      {displayName(child, defaultLocale)}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </Panel>

          <Panel title="Kategorie löschen" description="Zugeordnete Produkte bleiben erhalten und verlieren nur die Zuordnung.">
            {!can(user.role, "products.write") ? (
              <p className="text-sm text-muted-foreground">Für das Löschen fehlt die Berechtigung (products.write).</p>
            ) : children.length > 0 ? (
              <p className="text-sm text-muted-foreground">
                Die Kategorie hat Unterkategorien. Verschieben oder löschen Sie diese zuerst.
              </p>
            ) : (
              <ActionButton
                action={deleteCategoryAction}
                fields={{ id: category.id }}
                variant="danger"
                confirm={{
                  title: `Kategorie „${name}“ löschen?`,
                  description:
                    category.productCount > 0
                      ? `${category.productCount} ${category.productCount === 1 ? "Produkt verliert" : "Produkte verlieren"} die Zuordnung. Das lässt sich nicht rückgängig machen.`
                      : "Die Kategorie wird endgültig gelöscht. Das lässt sich nicht rückgängig machen.",
                  confirmLabel: "Endgültig löschen",
                }}
              >
                Kategorie löschen
              </ActionButton>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
