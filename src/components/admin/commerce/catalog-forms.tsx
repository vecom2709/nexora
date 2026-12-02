"use client";

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea, type SelectOption } from "@/components/ui/input";
import { FormFooter, FormGrid } from "./form-parts";
import { useAdminAction, type FormAction } from "./use-admin-action";

const VAT_CLASS_OPTIONS: SelectOption[] = [
  { value: "standard", label: "Regelsatz" },
  { value: "reduced", label: "Ermäßigt" },
  { value: "super_reduced", label: "Stark ermäßigt" },
  { value: "zero", label: "Nullsatz" },
];

function CancelLink({ href, children = "Abbrechen" }: { href: string; children?: string }) {
  return (
    <Link href={href} className={buttonVariants({ variant: "ghost" })}>
      {children}
    </Link>
  );
}

/* ------------------------------------------------------------------ */
/* Kategorien                                                          */
/* ------------------------------------------------------------------ */

export type CategoryFormValues = {
  id: string | null;
  slug: string;
  parentId: string;
  position: string;
  imageUrl: string;
  active: boolean;
};

/** Kategorie anlegen (mit Name und Beschreibung in der Standardsprache) oder Stammdaten aendern. */
export function CategoryForm({
  action,
  values,
  parentOptions,
  defaultLocaleLabel,
  cancelHref,
}: {
  action: FormAction;
  values: CategoryFormValues;
  parentOptions: SelectOption[];
  defaultLocaleLabel: string;
  cancelHref: string;
}) {
  const { result, pending, onSubmit, error } = useAdminAction(action);
  const creating = values.id === null;
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      {values.id ? <input type="hidden" name="id" value={values.id} /> : null}
      <FormGrid>
        {creating ? (
          <>
            <Field label={`Name (${defaultLocaleLabel})`} hint="Weitere Sprachen folgen nach dem Anlegen." error={error("name")} required className="sm:col-span-2">
              <Input name="name" maxLength={200} autoComplete="off" />
            </Field>
            <Field label={`Beschreibung (${defaultLocaleLabel})`} optionalLabel="optional" error={error("description")} className="sm:col-span-2">
              <Textarea name="description" rows={3} maxLength={5000} />
            </Field>
          </>
        ) : null}
        <Field
          label="Slug"
          optionalLabel={creating ? "optional" : undefined}
          hint={creating ? "Adressbestandteil. Leer = wird aus dem Namen gebildet." : "Adressbestandteil der Kategorie. Eine Änderung ändert die Adresse im Shop."}
          error={error("slug")}
        >
          <Input name="slug" defaultValue={values.slug} maxLength={200} autoComplete="off" spellCheck={false} className="font-mono" />
        </Field>
        <Field label="Oberkategorie" error={error("parentId")}>
          <Select name="parentId" defaultValue={values.parentId} placeholder="Keine (oberste Ebene)" options={parentOptions} />
        </Field>
        <Field label="Position" hint="Kleinere Zahlen stehen weiter vorn. Die Reihenfolge lässt sich auch in der Liste ändern." error={error("position")}>
          <Input name="position" defaultValue={values.position} inputMode="numeric" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label="Bild-Adresse" optionalLabel="optional" hint="https-Adresse oder ein Bild aus der Medienbibliothek (Einstellungen → Startseite → „Adresse kopieren“, beginnt mit /media/)." error={error("imageUrl")}>
          <Input name="imageUrl" type="text" defaultValue={values.imageUrl} maxLength={2048} autoComplete="off" spellCheck={false} />
        </Field>
      </FormGrid>
      <Checkbox
        name="active"
        defaultChecked={values.active}
        label="Aktiv"
        description="Eine inaktive Kategorie blendet im Shop auch alle ihre Unterkategorien aus."
      />
      <FormFooter
        result={result}
        pending={pending}
        submitLabel={creating ? "Kategorie anlegen" : "Änderungen speichern"}
        extra={<CancelLink href={cancelHref}>{creating ? "Abbrechen" : "Zurück zur Liste"}</CancelLink>}
      />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Uebersetzungen                                                      */
/* ------------------------------------------------------------------ */

export type TranslationFormValues = {
  locale: string;
  name: string;
  description: string;
  seoTitle?: string;
  seoDescription?: string;
};

/**
 * Uebersetzung einer Sprache (Produkt oder Kategorie). Der `key` am Aufrufer sorgt dafuer, dass beim Wechsel
 * der Sprache ein frisches Formular entsteht.
 */
export function TranslationForm({
  action,
  entityId,
  entityField,
  kind,
  values,
  localeLabel,
  lang,
}: {
  action: FormAction;
  entityId: string;
  /** Name des versteckten Feldes mit der Kennung ("productId" bzw. "id"). */
  entityField: string;
  kind: "product" | "category";
  values: TranslationFormValues;
  localeLabel: string;
  /** Sprachcode fuer das lang-Attribut der Eingabefelder (Rechtschreibpruefung, Screenreader). */
  lang: string;
}) {
  const { result, pending, onSubmit, error } = useAdminAction(action);
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <input type="hidden" name={entityField} value={entityId} />
      <input type="hidden" name="locale" value={values.locale} />
      <Field label={`Name (${localeLabel})`} error={error("name")} required>
        <Input name="name" defaultValue={values.name} maxLength={200} autoComplete="off" lang={lang} />
      </Field>
      <Field
        label={`Beschreibung (${localeLabel})`}
        optionalLabel="optional"
        hint={kind === "product" ? "Reiner Text. Leerzeilen trennen Absätze; HTML wird nicht interpretiert." : undefined}
        error={error("description")}
      >
        <Textarea name="description" defaultValue={values.description} rows={kind === "product" ? 12 : 4} maxLength={kind === "product" ? 50_000 : 5000} lang={lang} />
      </Field>
      {kind === "product" ? (
        <>
          <Field label="SEO-Titel" optionalLabel="optional" hint="Titel in Suchmaschinen. Leer = Produktname." error={error("seoTitle")}>
            <Input name="seoTitle" defaultValue={values.seoTitle ?? ""} maxLength={200} autoComplete="off" lang={lang} />
          </Field>
          <Field label="SEO-Beschreibung" optionalLabel="optional" hint="Kurztext in Suchmaschinen, etwa 150 Zeichen." error={error("seoDescription")}>
            <Textarea name="seoDescription" defaultValue={values.seoDescription ?? ""} rows={3} maxLength={500} lang={lang} />
          </Field>
        </>
      ) : null}
      <FormFooter result={result} pending={pending} submitLabel={`${localeLabel} speichern`} />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Produkt: Stammdaten                                                 */
/* ------------------------------------------------------------------ */

export type ProductBaseValues = {
  id: string | null;
  slug: string;
  brand: string;
  categoryId: string;
  supplierId: string;
  vatClass: string;
  hsCode: string;
  originCountry: string;
  featured: boolean;
};

export function ProductBaseForm({
  action,
  values,
  categoryOptions,
  supplierOptions,
  defaultLocaleLabel,
  cancelHref,
}: {
  action: FormAction;
  values: ProductBaseValues;
  categoryOptions: SelectOption[];
  supplierOptions: SelectOption[];
  defaultLocaleLabel: string;
  cancelHref: string;
}) {
  const { result, pending, onSubmit, error } = useAdminAction(action);
  const creating = values.id === null;
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      {values.id ? <input type="hidden" name="productId" value={values.id} /> : null}
      <FormGrid>
        {creating ? (
          <>
            <Field label={`Name (${defaultLocaleLabel})`} hint="Weitere Sprachen folgen nach dem Anlegen." error={error("name")} required className="sm:col-span-2">
              <Input name="name" maxLength={200} autoComplete="off" />
            </Field>
            <Field
              label={`Beschreibung (${defaultLocaleLabel})`}
              optionalLabel="optional"
              hint="Reiner Text. Leerzeilen trennen Absätze."
              error={error("description")}
              className="sm:col-span-2"
            >
              <Textarea name="description" rows={6} maxLength={50_000} />
            </Field>
          </>
        ) : null}
        <Field
          label="Slug"
          optionalLabel={creating ? "optional" : undefined}
          hint={creating ? "Adressbestandteil. Leer = wird aus dem Namen gebildet." : "Eine Änderung ändert die Adresse des Produkts im Shop."}
          error={error("slug")}
        >
          <Input name="slug" defaultValue={values.slug} maxLength={200} autoComplete="off" spellCheck={false} className="font-mono" />
        </Field>
        <Field label="Marke" optionalLabel="optional" error={error("brand")}>
          <Input name="brand" defaultValue={values.brand} maxLength={120} autoComplete="off" />
        </Field>
        <Field label="Kategorie" error={error("categoryId")}>
          <Select name="categoryId" defaultValue={values.categoryId} placeholder="Keine Kategorie" options={categoryOptions} />
        </Field>
        <Field label="Lieferant" hint="Bestimmt, an wen Bestellungen weitergeleitet werden." error={error("supplierId")}>
          <Select name="supplierId" defaultValue={values.supplierId} placeholder="Kein Lieferant" options={supplierOptions} />
        </Field>
        <Field label="Steuerklasse" hint="Der Steuersatz richtet sich nach Klasse und Bestimmungsland." error={error("vatClass")} required>
          <Select name="vatClass" defaultValue={values.vatClass} options={VAT_CLASS_OPTIONS} />
        </Field>
        <Field label="HS-Code" optionalLabel="optional" hint="Zolltarifnummer, 4 bis 10 Ziffern, z. B. 6109.10." error={error("hsCode")}>
          <Input name="hsCode" defaultValue={values.hsCode} maxLength={13} autoComplete="off" className="font-mono" />
        </Field>
        <Field label="Ursprungsland" optionalLabel="optional" hint="Zweistelliger Ländercode, z. B. IT oder CN." error={error("originCountry")}>
          <Input name="originCountry" defaultValue={values.originCountry} maxLength={2} autoComplete="off" autoCapitalize="characters" className="font-mono uppercase" />
        </Field>
      </FormGrid>
      <Checkbox name="featured" defaultChecked={values.featured} label="Hervorgehoben" description="Hervorgehobene Produkte erscheinen auf der Startseite des Shops." />
      <FormFooter
        result={result}
        pending={pending}
        submitLabel={creating ? "Produkt als Entwurf anlegen" : "Stammdaten speichern"}
        extra={<CancelLink href={cancelHref}>{creating ? "Abbrechen" : "Zurück zur Liste"}</CancelLink>}
      />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Produkt: Bilder                                                     */
/* ------------------------------------------------------------------ */

export function ImageAddForm({ action, productId }: { action: FormAction; productId: string }) {
  const { result, pending, onSubmit, error } = useAdminAction(action, { resetOnSuccess: true });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="productId" value={productId} />
      <FormGrid>
        <Field label="Bild-Adresse" hint="Nur https-Adressen (z. B. vom Lieferanten oder einem CDN)." error={error("url")} required>
          <Input name="url" type="url" maxLength={2048} autoComplete="off" spellCheck={false} placeholder="https://" />
        </Field>
        <Field label="Alt-Text" optionalLabel="optional" hint="Beschreibt das Bild für Screenreader und Suchmaschinen." error={error("alt")}>
          <Input name="alt" maxLength={300} autoComplete="off" />
        </Field>
      </FormGrid>
      <FormFooter result={result} pending={pending} submitLabel="Bild hinzufügen" success="Bild hinzugefügt." />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Produkt: Varianten                                                  */
/* ------------------------------------------------------------------ */

export type VariantFormInitial = {
  id: string | null;
  sku: string;
  title: string;
  optionsText: string;
  price: string;
  compareAt: string;
  cost: string;
  stock: string;
  allowBackorder: boolean;
  supplierSku: string;
  ean: string;
  weightGrams: string;
  active: boolean;
};

export function VariantForm({
  action,
  productId,
  values,
  pricesIncludeVat,
  cancelHref,
}: {
  action: FormAction;
  productId: string;
  values: VariantFormInitial;
  pricesIncludeVat: boolean;
  cancelHref: string;
}) {
  const { result, pending, onSubmit, error } = useAdminAction(action);
  const creating = values.id === null;
  const priceMeaning = pricesIncludeVat ? "inkl. USt." : "netto";
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <input type="hidden" name="productId" value={productId} />
      {values.id ? <input type="hidden" name="variantId" value={values.id} /> : null}
      <FormGrid>
        <Field label="SKU" hint="Eindeutige Artikelnummer im Shop." error={error("sku")} required>
          <Input name="sku" defaultValue={values.sku} maxLength={64} autoComplete="off" spellCheck={false} className="font-mono" />
        </Field>
        <Field label="Bezeichnung" optionalLabel="optional" hint="Zum Beispiel „Blau / M“. Leer bei nur einer Variante." error={error("title")}>
          <Input name="title" defaultValue={values.title} maxLength={200} autoComplete="off" />
        </Field>
        <Field
          label="Optionen"
          optionalLabel="optional"
          hint="Eine Option je Zeile im Format „Name: Wert“, z. B. „Farbe: Blau“."
          error={error("optionsText")}
          className="sm:col-span-2"
        >
          <Textarea name="optionsText" defaultValue={values.optionsText} rows={3} maxLength={2000} spellCheck={false} />
        </Field>
        <Field label={`Verkaufspreis in € (${priceMeaning})`} hint="Dezimalzahl, z. B. 49,90." error={error("price")} required>
          <Input name="price" defaultValue={values.price} inputMode="decimal" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label={`Streichpreis in € (${priceMeaning})`} optionalLabel="optional" hint="Früherer Preis; muss über dem Verkaufspreis liegen." error={error("compareAt")}>
          <Input name="compareAt" defaultValue={values.compareAt} inputMode="decimal" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label="Einkaufspreis in € (netto)" hint="Grundlage der Marge und der Lieferantenbestellung." error={error("cost")}>
          <Input name="cost" defaultValue={values.cost} inputMode="decimal" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label="Gewicht in g" hint="Bestimmt den Versandtarif." error={error("weightGrams")}>
          <Input name="weightGrams" defaultValue={values.weightGrams} inputMode="numeric" autoComplete="off" className="tabular-nums" />
        </Field>
        {creating ? (
          <Field label="Anfangsbestand" hint="Später über die Bestandskorrektur ändern." error={error("stock")}>
            <Input name="stock" defaultValue={values.stock} inputMode="numeric" autoComplete="off" className="tabular-nums" />
          </Field>
        ) : null}
        <Field label="Lieferanten-SKU" optionalLabel="optional" hint="Artikelnummer beim Lieferanten (Feed-Abgleich, Bestellung)." error={error("supplierSku")}>
          <Input name="supplierSku" defaultValue={values.supplierSku} maxLength={100} autoComplete="off" spellCheck={false} className="font-mono" />
        </Field>
        <Field label="EAN / GTIN" optionalLabel="optional" hint="8 bis 14 Ziffern." error={error("ean")}>
          <Input name="ean" defaultValue={values.ean} maxLength={14} inputMode="numeric" autoComplete="off" className="font-mono" />
        </Field>
      </FormGrid>
      <div className="flex flex-col gap-1">
        <Checkbox
          name="allowBackorder"
          defaultChecked={values.allowBackorder}
          label="Nachlieferung erlauben (Backorder)"
          description="Die Variante bleibt bestellbar, auch wenn der Bestand 0 ist."
        />
        <Checkbox name="active" defaultChecked={values.active} label="Aktiv" description="Nur aktive Varianten sind im Shop sichtbar." />
      </div>
      <FormFooter
        result={result}
        pending={pending}
        submitLabel={creating ? "Variante anlegen" : "Variante speichern"}
        extra={<CancelLink href={cancelHref}>{creating ? "Abbrechen" : "Schließen"}</CancelLink>}
      />
    </form>
  );
}

/** Bestandskorrektur: Zugang/Abgang oder gezaehlter Bestand (Inventur). Atomar ueber das Katalogmodul. */
export function StockForm({ action, productId, variantId, stock }: { action: FormAction; productId: string; variantId: string; stock: number }) {
  const { result, pending, onSubmit, error } = useAdminAction(action, { resetOnSuccess: true });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="variantId" value={variantId} />
      <p className="text-sm text-muted-foreground">
        Aktueller Bestand: <span className="font-semibold text-foreground tabular-nums">{stock.toLocaleString("de-DE")}</span>
        {stock < 0 ? " (negativ durch Nachlieferungen)" : ""}
      </p>
      <FormGrid>
        <Field label="Art der Korrektur" error={error("mode")} required>
          <Select
            name="mode"
            defaultValue="adjust"
            options={[
              { value: "adjust", label: "Zugang / Abgang buchen" },
              { value: "set", label: "Gezählten Bestand setzen (Inventur)" },
            ]}
          />
        </Field>
        <Field label="Menge" hint="Zugang z. B. 10, Abgang z. B. -2; bei Inventur der gezählte Bestand." error={error("amount")} required>
          {/* Kein inputMode="numeric": auf manchen Bildschirmtastaturen fehlt dort das Minuszeichen. */}
          <Input name="amount" autoComplete="off" className="tabular-nums" />
        </Field>
      </FormGrid>
      <FormFooter result={result} pending={pending} submitLabel="Bestand buchen" success="Bestand gebucht." />
    </form>
  );
}
