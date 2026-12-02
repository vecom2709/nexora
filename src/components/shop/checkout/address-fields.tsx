"use client";

import { useTranslations } from "next-intl";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import type { CheckoutAddressValues } from "./schema";

export type CountryOption = { code: string; name: string };

type AddressFieldsProps = {
  /** Feldpraefix und autocomplete-Abschnitt. */
  kind: "shipping" | "billing";
  values: CheckoutAddressValues;
  onChange: (patch: Partial<CheckoutAddressValues>) => void;
  /** Uebersetzte Fehlermeldung eines Feldes ("shipping.city") oder undefined. */
  errorFor: (field: string) => string | undefined;
  countries: CountryOption[];
  /** Firmenname ist Pflicht (Geschaeftskunde, Rechnungsanschrift). */
  companyRequired?: boolean;
  disabled?: boolean;
};

/** Adressfelder der Kasse; in Italien mit Provinzkuerzel und fuenfstelliger Postleitzahl (CAP). */
export function AddressFields({ kind, values, onChange, errorFor, countries, companyRequired = false, disabled = false }: AddressFieldsProps) {
  const t = useTranslations("checkout");
  const tCommon = useTranslations("common");
  const optional = tCommon("form.optional");
  const italy = values.country.toUpperCase() === "IT";
  const name = (field: keyof CheckoutAddressValues) => `${kind}.${field}`;
  const autoComplete = (token: string) => `${kind} ${token}`;

  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-6">
      <Field label={t("address.country")} required error={errorFor(name("country"))} className="sm:col-span-6">
        <Select
          name={name("country")}
          value={values.country}
          onChange={(event) => onChange({ country: event.target.value })}
          options={countries.map((country) => ({ value: country.code, label: country.name }))}
          placeholder={t("address.countryPlaceholder")}
          autoComplete={autoComplete("country")}
          disabled={disabled}
        />
      </Field>

      <Field label={t("address.name")} required error={errorFor(name("name"))} className="sm:col-span-6">
        <Input
          name={name("name")}
          value={values.name}
          onChange={(event) => onChange({ name: event.target.value })}
          autoComplete={autoComplete("name")}
          maxLength={200}
          disabled={disabled}
        />
      </Field>

      <Field
        label={t("address.company")}
        required={companyRequired}
        optionalLabel={optional}
        error={errorFor(name("company"))}
        className="sm:col-span-6"
      >
        <Input
          name={name("company")}
          value={values.company}
          onChange={(event) => onChange({ company: event.target.value })}
          autoComplete={autoComplete("organization")}
          maxLength={200}
          disabled={disabled}
        />
      </Field>

      <Field label={t("address.line1")} required error={errorFor(name("line1"))} className="sm:col-span-6">
        <Input
          name={name("line1")}
          value={values.line1}
          onChange={(event) => onChange({ line1: event.target.value })}
          autoComplete={autoComplete("address-line1")}
          maxLength={200}
          disabled={disabled}
        />
      </Field>

      <Field label={t("address.line2")} optionalLabel={optional} error={errorFor(name("line2"))} className="sm:col-span-6">
        <Input
          name={name("line2")}
          value={values.line2}
          onChange={(event) => onChange({ line2: event.target.value })}
          autoComplete={autoComplete("address-line2")}
          maxLength={200}
          disabled={disabled}
        />
      </Field>

      <Field
        label={italy ? t("address.postalCodeIt") : t("address.postalCode")}
        required
        error={errorFor(name("postalCode"))}
        className="sm:col-span-2"
      >
        <Input
          name={name("postalCode")}
          value={values.postalCode}
          onChange={(event) => onChange({ postalCode: event.target.value })}
          autoComplete={autoComplete("postal-code")}
          inputMode={italy ? "numeric" : undefined}
          maxLength={20}
          disabled={disabled}
        />
      </Field>

      <Field label={t("address.city")} required error={errorFor(name("city"))} className={italy ? "sm:col-span-2" : "sm:col-span-4"}>
        <Input
          name={name("city")}
          value={values.city}
          onChange={(event) => onChange({ city: event.target.value })}
          autoComplete={autoComplete("address-level2")}
          maxLength={120}
          disabled={disabled}
        />
      </Field>

      {italy ? (
        <Field
          label={t("address.provinceIt")}
          required
          hint={t("address.provinceItHint")}
          error={errorFor(name("province"))}
          className="sm:col-span-2"
        >
          <Input
            name={name("province")}
            value={values.province}
            onChange={(event) => onChange({ province: event.target.value.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 2) })}
            autoComplete={autoComplete("address-level1")}
            autoCapitalize="characters"
            maxLength={2}
            className="uppercase"
            disabled={disabled}
          />
        </Field>
      ) : (
        <Field label={t("address.province")} optionalLabel={optional} error={errorFor(name("province"))} className="sm:col-span-6">
          <Input
            name={name("province")}
            value={values.province}
            onChange={(event) => onChange({ province: event.target.value })}
            autoComplete={autoComplete("address-level1")}
            maxLength={60}
            disabled={disabled}
          />
        </Field>
      )}

      <Field
        label={t("address.phone")}
        optionalLabel={optional}
        hint={kind === "shipping" ? t("address.phoneHint") : undefined}
        error={errorFor(name("phone"))}
        className="sm:col-span-6"
      >
        <Input
          name={name("phone")}
          type="tel"
          value={values.phone}
          onChange={(event) => onChange({ phone: event.target.value })}
          autoComplete={autoComplete("tel")}
          maxLength={40}
          disabled={disabled}
        />
      </Field>
    </div>
  );
}
