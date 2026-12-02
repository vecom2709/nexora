import type { Metadata } from "next";
import { can } from "@/lib/permissions";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, ExternalLink, Images, Layers, Plus } from "lucide-react";
import { z } from "zod";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { ActionButton } from "@/components/admin/commerce/action-button";
import { ImageAddForm, ProductBaseForm, StockForm, TranslationForm, VariantForm } from "@/components/admin/commerce/catalog-forms";
import { LinkTabs, Panel } from "@/components/admin/commerce/list-parts";
import { categoryOptions, displayName, missingLocales } from "@/components/admin/commerce/lib/catalog";
import { formatDateTime } from "@/components/admin/commerce/lib/dates";
import { centsToInput, firstParam, formatBp, hrefWithParams, isHttpsUrl, optionsToText } from "@/components/admin/commerce/lib/forms";
import { requirePermissionPage } from "@/components/admin/products/guard";
import { LOCALE_LABELS, VAT_CLASS_LABELS } from "@/components/admin/commerce/lib/labels";
import { LocaleTabs, TranslationCount } from "@/components/admin/commerce/locale-tabs";
import { Alert } from "@/components/ui/alert";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-display";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { isLocale, SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import { ADMIN_ROUTES, SHOP_ROUTES } from "@/lib/ui/routes";
import { adminGetProduct, adminListCategories, type AdminProduct, type AdminVariant } from "@/server/catalog";
import type { ApprovalState, SessionUser } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { listSuppliers } from "@/server/suppliers";
import { getPublishState } from "@/server/publisher";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getAdminTranslations } from "@/i18n/admin";
import { CalculationTab } from "./calculation-tab";
import { ComplianceTab } from "./compliance-tab";
import { ApprovalPanel, PublishChecksPanel, SeoPanel } from "./publish-panels";
import {
  addProductImageAction,
  adjustStockAction,
  deleteProductAction,
  deleteVariantAction,
  moveProductImageAction,
  removeProductImageAction,
  saveProductTranslationAction,
  saveVariantAction,
  setProductStatusAction,
  updateProductAction,
} from "../actions";

export const metadata: Metadata = { title: "Produkt" };

const TABS = ["stammdaten", "uebersetzungen", "bilder", "varianten", "kalkulation", "compliance", "status"] as const;
type Tab = (typeof TABS)[number];

const money = (cents: number) => formatMoney(cents, "de");
const linkClass = "rounded-xs font-medium text-accent underline-offset-4 hover:underline";

type Query = Record<string, string | string[] | undefined>;

export default async function AdminProductDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const user = await requirePermissionPage("products.read");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const product = await adminGetProduct(id);
  if (!product) notFound();
  const settings = await getSettings();
  const query = await searchParams;

  const defaultLocale = settings.shop.defaultLocale;
  const tabParam = firstParam(query.tab);
  const tab: Tab = (TABS as readonly string[]).includes(tabParam) ? (tabParam as Tab) : "stammdaten";
  const basePath = `${ADMIN_ROUTES.products}/${product.id}`;
  const name = displayName(product, defaultLocale);
  const translated = product.translations.filter((t) => t.name.trim() !== "").length;
  const publishState = await getPublishState(product.id);
  const ti = await getAdminTranslations("products");
  const common = await getAdminTranslations("common");
  const complianceTone = publishState.complianceStatus === "ok" ? "success" : publishState.complianceStatus === "blocked" ? "danger" : "warning";

  return (
    <AdminIntlProvider namespaces={["products"]}>
      <AdminPageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {name}
            <StatusBadge kind="product" status={product.status} />
          </span>
        }
        description={
          <>
            <span className="font-mono text-[0.8125rem]">{product.slug}</span> · zuletzt geändert {formatDateTime(product.updatedAt)}
          </>
        }
        breadcrumbs={[{ label: "Produkte", href: ADMIN_ROUTES.products }, { label: name }]}
        actions={
          product.status === "active" ? (
            <a
              href={`/${defaultLocale}${SHOP_ROUTES.product(product.slug)}`}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline" })}
            >
              <ExternalLink aria-hidden="true" className="size-4" />
              Im Shop ansehen
              <span className="sr-only">(öffnet in neuem Tab)</span>
            </a>
          ) : undefined
        }
      />

      {firstParam(query.created) === "1" ? (
        <Alert tone="success" live title="Das Produkt wurde als Entwurf angelegt" className="mb-4">
          Legen Sie jetzt mindestens eine Variante mit Preis an. Danach lässt sich die Veröffentlichung unter „Status & Freigabe“ anfordern.
        </Alert>
      ) : null}

      <LinkTabs
        label="Bereiche des Produkts"
        active={tab}
        tabs={[
          { key: "stammdaten", label: "Stammdaten", href: basePath },
          { key: "uebersetzungen", label: "Übersetzungen", href: hrefWithParams(basePath, { tab: "uebersetzungen" }), badge: <TranslationCount present={translated} /> },
          { key: "bilder", label: "Bilder", href: hrefWithParams(basePath, { tab: "bilder" }), badge: <Badge>{product.images.length}</Badge> },
          { key: "varianten", label: "Varianten", href: hrefWithParams(basePath, { tab: "varianten" }), badge: <Badge>{product.variants.length}</Badge> },
          { key: "kalkulation", label: ti("tabs.calculation"), href: hrefWithParams(basePath, { tab: "kalkulation" }) },
          {
            key: "compliance",
            label: ti("tabs.compliance"),
            href: hrefWithParams(basePath, { tab: "compliance" }),
            badge: <Badge tone={complianceTone}>{common(`status.compliance.${publishState.complianceStatus}`)}</Badge>,
          },
          {
            key: "status",
            label: ti("tabs.status"),
            href: hrefWithParams(basePath, { tab: "status" }),
            badge: publishState.approvalState === "pending" ? <Badge tone="warning">{common("status.approval.pending")}</Badge> : undefined,
          },
        ]}
      />

      {tab === "stammdaten" ? <BaseTab product={product} defaultLocale={defaultLocale} /> : null}
      {tab === "uebersetzungen" ? <TranslationsTab product={product} defaultLocale={defaultLocale} basePath={basePath} query={query} user={user} /> : null}
      {tab === "bilder" ? <ImagesTab product={product} name={name} /> : null}
      {tab === "varianten" ? (
        <VariantsTab product={product} basePath={basePath} query={query} user={user} pricesIncludeVat={settings.tax.pricesIncludeVat} />
      ) : null}
      {tab === "kalkulation" ? <CalculationTab product={product} /> : null}
      {tab === "compliance" ? <ComplianceTab product={product} basePath={basePath} langParam={firstParam(query.lang)} /> : null}
      {tab === "status" ? (
        <StatusTab
          product={product}
          name={name}
          user={user}
          approvalState={publishState.approvalState}
          approvedAt={publishState.approvedAt}
          archivedNotice={firstParam(query.archived) === "1"}
        />
      ) : null}
    </AdminIntlProvider>
  );
}

/* ------------------------------------------------------------------ */
/* Stammdaten                                                          */
/* ------------------------------------------------------------------ */

async function BaseTab({ product, defaultLocale }: { product: AdminProduct; defaultLocale: Locale }) {
  const categories = await adminListCategories();
  const suppliers = await listSuppliers();
  // Der zugeordnete Lieferant bleibt waehlbar, auch wenn er inzwischen inaktiv ist.
  const supplierOptions = suppliers
    .filter((supplier) => supplier.active || supplier.id === product.supplierId)
    .map((supplier) => ({ value: supplier.id, label: supplier.active ? supplier.name : `${supplier.name} (inaktiv)` }));

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <Panel title="Stammdaten" className="lg:col-span-2">
        <ProductBaseForm
          action={updateProductAction}
          categoryOptions={categoryOptions(categories, defaultLocale)}
          supplierOptions={supplierOptions}
          defaultLocaleLabel={LOCALE_LABELS[defaultLocale]}
          cancelHref={ADMIN_ROUTES.products}
          values={{
            id: product.id,
            slug: product.slug,
            brand: product.brand ?? "",
            categoryId: product.categoryId ?? "",
            supplierId: product.supplierId ?? "",
            vatClass: product.vatClass,
            hsCode: product.hsCode ?? "",
            originCountry: product.originCountry ?? "",
            featured: product.featured,
          }}
        />
      </Panel>
      <Panel title="Überblick">
        <DataList
          items={[
            { label: "Status", value: <StatusBadge kind="product" status={product.status} /> },
            { label: "Steuerklasse", value: VAT_CLASS_LABELS[product.vatClass] ?? product.vatClass },
            {
              label: "Lieferant",
              value: product.supplierId ? (
                <Link href={`${ADMIN_ROUTES.suppliers}/${product.supplierId}`} className={linkClass}>
                  {product.supplierName ?? "anzeigen"}
                </Link>
              ) : (
                "–"
              ),
            },
            { label: "Varianten", value: String(product.variants.length) },
            { label: "Bilder", value: String(product.images.length) },
            { label: "In Bestellungen", value: product.hasOrders ? "Ja" : "Nein" },
            { label: "Angelegt", value: formatDateTime(product.createdAt) },
          ]}
        />
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Uebersetzungen                                                      */
/* ------------------------------------------------------------------ */

async function TranslationsTab({
  product,
  defaultLocale,
  basePath,
  query,
  user,
}: {
  product: AdminProduct;
  defaultLocale: Locale;
  basePath: string;
  query: Query;
  user: SessionUser;
}) {
  const ti = await getAdminTranslations("products");
  const missing = missingLocales(product.translations);
  const langParam = firstParam(query.lang);
  const lang: Locale = isLocale(langParam) ? langParam : defaultLocale;
  const translation = product.translations.find((t) => t.locale === lang);
  const hrefFor = Object.fromEntries(
    SUPPORTED_LOCALES.map((locale) => [locale, hrefWithParams(basePath, { tab: "uebersetzungen", lang: locale })]),
  ) as Record<Locale, string>;

  return (
    <div className="flex flex-col gap-6">
      {missing.length > 0 ? (
        <Alert tone="warning" className="max-w-4xl">
          {ti("translationsMissing", { locales: missing.map((l) => l.toUpperCase()).join(", ") })}
        </Alert>
      ) : null}
      <Panel
      title="Übersetzungen"
      description="Name und Beschreibung je Sprache. Fehlt eine Sprache, zeigt der Shop dort die Standardsprache."
      className="max-w-4xl"
    >
      <LocaleTabs
        active={lang}
        hrefFor={hrefFor}
        present={product.translations.filter((t) => t.name.trim() !== "").map((t) => t.locale)}
        defaultLocale={defaultLocale}
      />
      <TranslationForm
        key={lang}
        action={saveProductTranslationAction}
        entityId={product.id}
        entityField="productId"
        kind="product"
        localeLabel={LOCALE_LABELS[lang]}
        lang={lang}
        values={{
          locale: lang,
          name: translation?.name ?? "",
          description: translation?.description ?? "",
          seoTitle: translation?.seoTitle ?? "",
          seoDescription: translation?.seoDescription ?? "",
        }}
      />
    </Panel>
      <SeoPanel product={product} lang={lang} canWrite={can(user.role, "products.write")} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Bilder                                                              */
/* ------------------------------------------------------------------ */

function ImagesTab({ product, name }: { product: AdminProduct; name: string }) {
  const images = [...product.images].sort((a, b) => a.position - b.position);
  return (
    <div className="flex flex-col gap-6">
      <Panel title="Bilder" description="Das erste Bild ist das Hauptbild in Listen und auf der Produktseite.">
        {images.length === 0 ? (
          <EmptyState icon={<Images />} title="Noch keine Bilder" description="Fügen Sie unten das erste Bild über seine https-Adresse hinzu." className="py-10" />
        ) : (
          <ol className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {images.map((image, index) => {
              const label = `Bild ${index + 1}`;
              return (
                <li key={image.id} className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface">
                  <div className="relative aspect-square bg-muted">
                    {isHttpsUrl(image.url) ? (
                      <Image
                        src={image.url}
                        alt={image.alt ?? `${name} – ${label}`}
                        fill
                        sizes="(min-width: 1280px) 20vw, (min-width: 1024px) 28vw, (min-width: 640px) 45vw, 90vw"
                        className="object-contain"
                      />
                    ) : null}
                    {index === 0 ? (
                      <Badge tone="accent" className="absolute top-2 left-2">
                        Hauptbild
                      </Badge>
                    ) : null}
                  </div>
                  <div className="flex flex-1 flex-col gap-3 p-3">
                    <div className="flex min-w-0 flex-col gap-1 text-sm">
                      <span className="font-medium text-foreground">{label}</span>
                      <span className={image.alt ? "text-muted-foreground" : "text-warning"}>{image.alt ? `Alt-Text: ${image.alt}` : "Kein Alt-Text"}</span>
                      <span className="truncate font-mono text-xs text-subtle" title={image.url}>
                        {image.url}
                      </span>
                    </div>
                    <div className="mt-auto flex items-center justify-between gap-2">
                      <span className="inline-flex gap-1">
                        <ActionButton
                          action={moveProductImageAction}
                          fields={{ productId: product.id, id: image.id, direction: "up" }}
                          variant="ghost"
                          size="icon"
                          disabled={index === 0}
                          aria-label={`${label} nach vorn verschieben`}
                        >
                          <ArrowLeft aria-hidden="true" className="size-4" />
                        </ActionButton>
                        <ActionButton
                          action={moveProductImageAction}
                          fields={{ productId: product.id, id: image.id, direction: "down" }}
                          variant="ghost"
                          size="icon"
                          disabled={index === images.length - 1}
                          aria-label={`${label} nach hinten verschieben`}
                        >
                          <ArrowRight aria-hidden="true" className="size-4" />
                        </ActionButton>
                      </span>
                      <ActionButton
                        action={removeProductImageAction}
                        fields={{ productId: product.id, imageId: image.id }}
                        variant="outline"
                        size="sm"
                        successMessage="Bild entfernt."
                        confirm={{
                          title: `${label} entfernen?`,
                          description: "Das Bild wird aus dem Produkt entfernt. Die Datei beim Anbieter bleibt unberührt.",
                          confirmLabel: "Entfernen",
                        }}
                      >
                        Entfernen
                      </ActionButton>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </Panel>

      <Panel
        title="Bild hinzufügen"
        description="Bilder werden nicht hochgeladen, sondern über ihre Adresse eingebunden. Um den Alt-Text eines Bildes zu ändern, das Bild entfernen und neu hinzufügen."
        className="max-w-4xl"
      >
        {images.length >= 50 ? (
          <p className="text-sm text-muted-foreground">Je Produkt sind höchstens 50 Bilder möglich.</p>
        ) : (
          <ImageAddForm action={addProductImageAction} productId={product.id} />
        )}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Varianten                                                           */
/* ------------------------------------------------------------------ */

function marginCell(variant: AdminVariant) {
  if (variant.marginCents === null) return <span className="text-muted-foreground">–</span>;
  return (
    <span className={variant.marginCents < 0 ? "text-danger" : undefined}>
      {money(variant.marginCents)}
      <span className="block text-xs text-muted-foreground">{formatBp(variant.marginBp)}</span>
    </span>
  );
}

function VariantsTab({
  product,
  basePath,
  query,
  user,
  pricesIncludeVat,
}: {
  product: AdminProduct;
  basePath: string;
  query: Query;
  user: SessionUser;
  pricesIncludeVat: boolean;
}) {
  const variants = [...product.variants].sort((a, b) => a.position - b.position);
  const variantParam = firstParam(query.variant);
  const creating = variantParam === "new";
  const editing = creating ? undefined : variants.find((variant) => variant.id === variantParam);
  const listHref = hrefWithParams(basePath, { tab: "varianten" });
  const newHref = hrefWithParams(basePath, { tab: "varianten", variant: "new" });
  const newButton = (
    <Link href={newHref} scroll={false} className={buttonVariants({ variant: "primary", size: "sm" })}>
      <Plus aria-hidden="true" className="size-4" />
      Neue Variante
    </Link>
  );

  return (
    <div className="flex flex-col gap-6">
      {firstParam(query.saved) === "1" ? (
        <Alert tone="success" live>
          Die Variante wurde angelegt.
        </Alert>
      ) : null}
      {firstParam(query.removed) === "1" ? (
        <Alert tone="success" live>
          Die Variante wurde gelöscht.
        </Alert>
      ) : null}
      {firstParam(query.deactivated) === "1" ? (
        <Alert tone="info" live title="Die Variante wurde deaktiviert statt gelöscht">
          Sie kommt bereits in Bestellungen vor und bleibt deshalb erhalten.
        </Alert>
      ) : null}

      <Panel
        title="Varianten"
        description={`Verkaufspreise verstehen sich ${pricesIncludeVat ? "inklusive Umsatzsteuer" : "netto"}, Einkaufspreise netto. Die Marge bezieht sich auf den Inlandsverkauf.`}
        actions={variants.length > 0 ? newButton : undefined}
        flush={variants.length > 0}
      >
        {variants.length === 0 ? (
          <EmptyState
            icon={<Layers />}
            title="Noch keine Varianten"
            description="Ein Produkt braucht mindestens eine Variante mit SKU und Preis – auch wenn es nur eine Ausführung gibt."
            action={creating ? undefined : newButton}
            className="py-10"
          />
        ) : (
          <Table label="Varianten" wrapperClassName="rounded-none border-x-0 border-b-0">
            <TableHeader>
              <TableRow>
                <TableHead>SKU</TableHead>
                <TableHead>Bezeichnung</TableHead>
                <TableHead align="right">Verkaufspreis</TableHead>
                <TableHead align="right">Einkauf</TableHead>
                <TableHead align="right">Marge</TableHead>
                <TableHead align="right">Bestand</TableHead>
                <TableHead align="right">Gewicht</TableHead>
                <TableHead>Status</TableHead>
                <TableHead align="right">
                  <span className="sr-only">Aktionen</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {variants.map((variant) => (
                <TableRow key={variant.id} aria-current={editing?.id === variant.id ? "true" : undefined} className={editing?.id === variant.id ? "bg-accent-soft" : undefined}>
                  <TableCell>
                    <div className="flex flex-col gap-0.5">
                      <span className="font-mono text-[0.8125rem] font-medium">{variant.sku}</span>
                      {variant.supplierSku ? <span className="text-xs text-muted-foreground">Lieferant: {variant.supplierSku}</span> : null}
                      {variant.ean ? <span className="text-xs text-muted-foreground">EAN {variant.ean}</span> : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-0.5">
                      <span>{variant.title || <span className="text-muted-foreground">–</span>}</span>
                      {Object.keys(variant.options).length > 0 ? (
                        <span className="text-xs text-muted-foreground">
                          {Object.entries(variant.options)
                            .map(([key, value]) => `${key}: ${value}`)
                            .join(" · ")}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell align="right" className="whitespace-nowrap tabular-nums">
                    <span className="font-medium">{money(variant.priceCents)}</span>
                    {variant.compareAtCents !== null ? (
                      <span className="block text-xs text-muted-foreground">
                        <span className="sr-only">Streichpreis </span>
                        <s>{money(variant.compareAtCents)}</s>
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell align="right" className="whitespace-nowrap tabular-nums">
                    {variant.costCents > 0 ? money(variant.costCents) : <Badge tone="warning">fehlt</Badge>}
                  </TableCell>
                  <TableCell align="right" className="whitespace-nowrap tabular-nums">
                    {marginCell(variant)}
                  </TableCell>
                  <TableCell align="right" className="whitespace-nowrap tabular-nums">
                    <span className={variant.stock <= 0 ? "font-medium text-danger" : undefined}>{variant.stock.toLocaleString("de-DE")}</span>
                    {variant.allowBackorder ? <span className="block text-xs text-muted-foreground">Nachlieferung</span> : null}
                  </TableCell>
                  <TableCell align="right" className="whitespace-nowrap tabular-nums">
                    {variant.weightGrams > 0 ? `${variant.weightGrams.toLocaleString("de-DE")} g` : <span className="text-muted-foreground">–</span>}
                  </TableCell>
                  <TableCell>
                    <Badge tone={variant.active ? "success" : "neutral"} dot>
                      {variant.active ? "Aktiv" : "Inaktiv"}
                    </Badge>
                  </TableCell>
                  <TableCell align="right">
                    <Link
                      href={hrefWithParams(basePath, { tab: "varianten", variant: variant.id })}
                      scroll={false}
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                      aria-label={`Variante ${variant.sku} bearbeiten`}
                    >
                      Bearbeiten
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      {creating ? (
        <Panel title="Neue Variante" className="max-w-4xl">
          <VariantForm
            action={saveVariantAction}
            productId={product.id}
            pricesIncludeVat={pricesIncludeVat}
            cancelHref={listHref}
            values={{
              id: null,
              sku: "",
              title: "",
              optionsText: "",
              price: "",
              compareAt: "",
              cost: "",
              stock: "0",
              allowBackorder: false,
              supplierSku: "",
              ean: "",
              weightGrams: "",
              active: true,
            }}
          />
        </Panel>
      ) : null}

      {editing ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Panel title={`Variante ${editing.sku} bearbeiten`} className="lg:col-span-2">
            <VariantForm
              key={editing.id}
              action={saveVariantAction}
              productId={product.id}
              pricesIncludeVat={pricesIncludeVat}
              cancelHref={listHref}
              values={{
                id: editing.id,
                sku: editing.sku,
                title: editing.title,
                optionsText: optionsToText(editing.options),
                price: centsToInput(editing.priceCents),
                compareAt: centsToInput(editing.compareAtCents),
                cost: centsToInput(editing.costCents),
                stock: String(editing.stock),
                allowBackorder: editing.allowBackorder,
                supplierSku: editing.supplierSku ?? "",
                ean: editing.ean ?? "",
                weightGrams: String(editing.weightGrams),
                active: editing.active,
              }}
            />
          </Panel>
          <div className="flex flex-col gap-6">
            <Panel title="Bestand">
              <StockForm key={editing.id} action={adjustStockAction} productId={product.id} variantId={editing.id} stock={editing.stock} />
            </Panel>
            <Panel title="Marge je Stück" description="Bezogen auf den Inlandsverkauf.">
              <DataList
                items={[
                  { label: "Nettoerlös", value: editing.netPriceCents === null ? "–" : money(editing.netPriceCents) },
                  { label: "Einkaufspreis", value: money(editing.costCents) },
                  { label: "Marge", value: editing.marginCents === null ? "–" : `${money(editing.marginCents)} · ${formatBp(editing.marginBp)}` },
                ]}
              />
              {editing.netPriceCents === null ? (
                <p className="mt-3 text-sm text-muted-foreground">Für die Steuerklasse ist kein Steuersatz hinterlegt; die Marge lässt sich nicht berechnen.</p>
              ) : null}
            </Panel>
            <Panel title="Variante löschen" description="Bereits bestellte Varianten werden stattdessen deaktiviert.">
              {can(user.role, "products.write") ? (
                <ActionButton
                  action={deleteVariantAction}
                  fields={{ productId: product.id, variantId: editing.id }}
                  variant="danger"
                  confirm={{
                    title: `Variante ${editing.sku} löschen?`,
                    description: "Die Variante wird endgültig gelöscht. Kommt sie in Bestellungen vor, wird sie nur deaktiviert.",
                    confirmLabel: "Löschen",
                  }}
                >
                  Variante löschen
                </ActionButton>
              ) : (
                <p className="text-sm text-muted-foreground">Für das Löschen fehlt die Berechtigung (products.write).</p>
              )}
            </Panel>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Status                                                              */
/* ------------------------------------------------------------------ */

function StatusTab({
  product,
  name,
  user,
  approvalState,
  approvedAt,
  archivedNotice,
}: {
  product: AdminProduct;
  name: string;
  user: SessionUser;
  approvalState: ApprovalState;
  approvedAt: Date | null;
  archivedNotice: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
        {archivedNotice ? (
          <Alert tone="info" live title="Das Produkt wurde archiviert statt gelöscht">
            Es kommt in Bestellungen vor. Bestellungen und Belege bleiben dadurch vollständig.
          </Alert>
        ) : null}
        <PublishChecksPanel productId={product.id} />
      </div>

      <div className="flex min-w-0 flex-col gap-6">
        <ApprovalPanel product={product} approvalState={approvalState} approvedAt={approvedAt} user={user} />
        <Panel
          title="Status"
          description={
            product.status === "active"
              ? "Das Produkt ist im Shop sichtbar und bestellbar."
              : product.status === "draft"
                ? "Entwurf – im Shop nicht sichtbar."
                : "Archiviert – im Shop nicht sichtbar, bleibt für Bestellungen und Belege erhalten."
          }
        >
          <div className="flex flex-col gap-3">
            {product.status !== "draft" ? (
              <ActionButton
                action={setProductStatusAction}
                fields={{ productId: product.id, status: "draft" }}
                successMessage="Produkt ist jetzt ein Entwurf."
                confirm={
                  product.status === "active"
                    ? {
                        title: "Produkt deaktivieren?",
                        description: "Das Produkt verschwindet aus dem Shop, bis es wieder aktiviert wird.",
                        confirmLabel: "Auf Entwurf setzen",
                        variant: "primary",
                      }
                    : undefined
                }
                fullWidth
              >
                Auf Entwurf setzen
              </ActionButton>
            ) : null}
            {product.status !== "archived" ? (
              <ActionButton
                action={setProductStatusAction}
                fields={{ productId: product.id, status: "archived" }}
                successMessage="Produkt archiviert."
                confirm={{
                  title: `„${name}“ archivieren?`,
                  description: "Das Produkt verschwindet aus dem Shop und aus den Standardlisten. Es lässt sich jederzeit wieder auf Entwurf setzen.",
                  confirmLabel: "Archivieren",
                }}
                fullWidth
              >
                Archivieren
              </ActionButton>
            ) : null}
          </div>
        </Panel>

        <Panel
          title="Produkt löschen"
          description={
            product.hasOrders
              ? "Das Produkt kommt in Bestellungen vor. Beim Löschen wird es deshalb archiviert, nicht entfernt."
              : "Das Produkt wird mit allen Varianten, Bildern und Übersetzungen endgültig gelöscht."
          }
        >
          {can(user.role, "products.write") ? (
            <ActionButton
              action={deleteProductAction}
              fields={{ productId: product.id }}
              variant="danger"
              confirm={{
                title: `„${name}“ löschen?`,
                description: product.hasOrders
                  ? "Das Produkt kommt in Bestellungen vor und wird archiviert statt gelöscht."
                  : "Das Produkt wird endgültig gelöscht. Das lässt sich nicht rückgängig machen.",
                confirmLabel: product.hasOrders ? "Archivieren" : "Endgültig löschen",
              }}
            >
              Produkt löschen
            </ActionButton>
          ) : (
            <p className="text-sm text-muted-foreground">Für das Löschen fehlt die Berechtigung (products.write).</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
