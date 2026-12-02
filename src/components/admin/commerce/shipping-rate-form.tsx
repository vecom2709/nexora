"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { FormFooter, FormGrid } from "./form-parts";
import { useAdminAction, type FormAction } from "./use-admin-action";

export type ShippingRateFormValues = {
  id: string | null;
  name: string;
  countries: string[];
  minWeightGrams: string;
  maxWeightGrams: string;
  price: string;
  freeAbove: string;
  deliveryDaysMin: string;
  deliveryDaysMax: string;
  active: boolean;
};

export type { CountryOption } from "./lib/shipping";
import type { CountryOption } from "./lib/shipping";

/** Versandtarif anlegen oder bearbeiten. Laender als Mehrfachauswahl mit "Alle EU-Laender". */
export function ShippingRateForm({
  action,
  values,
  countryOptions,
  cancelHref,
  priceHint,
}: {
  action: FormAction;
  values: ShippingRateFormValues;
  countryOptions: CountryOption[];
  cancelHref: string;
  /** "inkl. USt." bzw. "netto" - gleiche Preisbedeutung wie die Artikelpreise. */
  priceHint: string;
}) {
  const { result, pending, onSubmit, error } = useAdminAction(action);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(values.countries));
  const legendId = useId();
  const countryErrorId = useId();
  const euCodes = countryOptions.filter((option) => option.eu).map((option) => option.code);
  const allEuSelected = euCodes.every((code) => selected.has(code));
  const countryError = error("countries");

  const toggle = (code: string, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(code);
      else next.delete(code);
      return next;
    });
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-8">
      {values.id ? <input type="hidden" name="id" value={values.id} /> : null}

      <FormGrid>
        <Field label="Name" hint="So erscheint der Tarif im Checkout, z. B. „Standardversand“." error={error("name")} required className="sm:col-span-2">
          <Input name="name" defaultValue={values.name} maxLength={120} autoComplete="off" />
        </Field>
        <Field label="Preis in €" hint={`Dezimalzahl, z. B. 5,90 (${priceHint}).`} error={error("price")} required>
          <Input name="price" defaultValue={values.price} inputMode="decimal" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field
          label="Versandkostenfrei ab (€)"
          optionalLabel="optional"
          hint="Warenwert nach Rabatt, ab dem der Versand nichts kostet. Leer = nie kostenlos."
          error={error("freeAbove")}
        >
          <Input name="freeAbove" defaultValue={values.freeAbove} inputMode="decimal" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label="Mindestgewicht in g" hint="Leer = ab 0 g." error={error("minWeightGrams")}>
          <Input name="minWeightGrams" defaultValue={values.minWeightGrams} inputMode="numeric" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label="Höchstgewicht in g" optionalLabel="optional" hint="Leer = ohne Obergrenze." error={error("maxWeightGrams")}>
          <Input name="maxWeightGrams" defaultValue={values.maxWeightGrams} inputMode="numeric" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label="Lieferzeit von (Tage)" error={error("deliveryDaysMin")} required>
          <Input name="deliveryDaysMin" defaultValue={values.deliveryDaysMin} inputMode="numeric" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label="Lieferzeit bis (Tage)" error={error("deliveryDaysMax")} required>
          <Input name="deliveryDaysMax" defaultValue={values.deliveryDaysMax} inputMode="numeric" autoComplete="off" className="tabular-nums" />
        </Field>
      </FormGrid>

      <fieldset aria-labelledby={legendId} aria-describedby={countryError ? countryErrorId : undefined} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <span id={legendId} className="text-sm font-medium text-foreground">
              Länder
              <span aria-hidden="true" className="ml-0.5 text-danger">
                *
              </span>
            </span>
            <span className="text-sm text-muted-foreground" aria-live="polite">
              {selected.size === 0 ? "Kein Land ausgewählt" : `${selected.size} ${selected.size === 1 ? "Land" : "Länder"} ausgewählt`}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              aria-pressed={allEuSelected}
              onClick={() => setSelected((current) => new Set([...current, ...euCodes]))}
            >
              Alle EU-Länder
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())} disabled={selected.size === 0}>
              Auswahl leeren
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-x-6 gap-y-1 rounded-xl border border-border p-4 sm:grid-cols-2 lg:grid-cols-3">
          {countryOptions.map((option) => (
            <Checkbox
              key={option.code}
              name="countries"
              value={option.code}
              label={option.label}
              checked={selected.has(option.code)}
              onChange={(event) => toggle(option.code, event.currentTarget.checked)}
            />
          ))}
        </div>
        {countryError ? (
          <p id={countryErrorId} role="alert" className="text-sm font-medium text-danger">
            {countryError}
          </p>
        ) : null}
      </fieldset>

      <Checkbox
        name="active"
        defaultChecked={values.active}
        label="Aktiv"
        description="Nur aktive Tarife werden im Checkout angeboten."
      />

      <FormFooter
        result={result}
        pending={pending}
        submitLabel={values.id ? "Änderungen speichern" : "Tarif anlegen"}
        extra={
          <Link href={cancelHref} className={buttonVariants({ variant: "ghost" })}>
            {values.id ? "Zurück zur Liste" : "Abbrechen"}
          </Link>
        }
      />
    </form>
  );
}
