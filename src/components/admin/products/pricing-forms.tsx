"use client";

import { useState } from "react";
import Link from "next/link";
import { FormGrid } from "@/components/admin/commerce/form-parts";
import { buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea, type SelectOption } from "@/components/ui/input";
import { useAdminTranslations } from "@/i18n/admin-client";
import { TFormFooter, useTAction, type TFormAction } from "./action-kit";

export type PricingRuleFormValues = {
  id: string | null;
  name: string;
  scope: "global" | "category";
  categoryId: string;
  priority: string;
  targetMargin: string;
  minProfit: string;
  minMargin: string;
  maxPrice: string;
  rounding: "none" | "x90" | "x99" | "x00";
  paymentFeeBp: string;
  paymentFeeFixed: string;
  returnRate: string;
  adCost: string;
  otherCost: string;
  autoAdjust: boolean;
  autoDeactivate: boolean;
  active: boolean;
  notes: string;
};

export function PricingRuleForm({
  action,
  values,
  categoryOptions,
  cancelHref,
}: {
  action: TFormAction;
  values: PricingRuleFormValues;
  categoryOptions: SelectOption[];
  cancelHref: string | null;
}) {
  const t = useAdminTranslations("pricing");
  const creating = values.id === null;
  const [scope, setScope] = useState(values.scope);
  const { result, pending, onSubmit, error } = useTAction(action, { successMessage: creating ? undefined : t("form.saved") });
  const money = (name: keyof PricingRuleFormValues, label: string, hint?: string) => (
    <Field label={label} hint={hint} error={error(name)}>
      <Input name={name} defaultValue={String(values[name])} inputMode="decimal" autoComplete="off" className="tabular-nums" />
    </Field>
  );
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      {values.id ? <input type="hidden" name="ruleId" value={values.id} /> : null}
      <FormGrid>
        <Field label={t("form.name")} error={error("name")}>
          <Input name="name" defaultValue={values.name} maxLength={120} autoComplete="off" />
        </Field>
        <Field label={t("form.priority")} hint={t("form.priorityHint")} error={error("priority")}>
          <Input name="priority" defaultValue={values.priority} inputMode="numeric" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label={t("form.scope")} error={error("scope")}>
          <Select
            name="scope"
            value={scope}
            onChange={(event) => setScope(event.target.value === "category" ? "category" : "global")}
            options={[
              { value: "global", label: t("form.scopeGlobal") },
              { value: "category", label: t("form.scopeCategory") },
            ]}
          />
        </Field>
        {scope === "category" ? (
          <Field label={t("form.category")} error={error("categoryId")} required>
            <Select name="categoryId" defaultValue={values.categoryId} placeholder={t("form.categoryPlaceholder")} options={categoryOptions} />
          </Field>
        ) : (
          <input type="hidden" name="categoryId" value="" />
        )}
      </FormGrid>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-sm font-semibold">{t("form.targetsLegend")}</legend>
        <FormGrid>
          {money("targetMargin", t("form.targetMargin"), t("form.targetMarginHint"))}
          <Field label={t("form.rounding")} error={error("rounding")}>
            <Select
              name="rounding"
              defaultValue={values.rounding}
              options={[
                { value: "none", label: t("form.roundingNone") },
                { value: "x90", label: t("form.roundingX90") },
                { value: "x99", label: t("form.roundingX99") },
                { value: "x00", label: t("form.roundingX00") },
              ]}
            />
          </Field>
          {money("minProfit", t("form.minProfit"))}
          {money("minMargin", t("form.minMargin"))}
          {money("maxPrice", t("form.maxPrice"))}
        </FormGrid>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-1 text-sm font-semibold">{t("form.costsLegend")}</legend>
        <p className="text-sm text-muted-foreground">{t("form.costsHint")}</p>
        <FormGrid>
          {money("paymentFeeBp", t("form.paymentFeeBp"), t("form.paymentFeeHint"))}
          {money("paymentFeeFixed", t("form.paymentFeeFixed"))}
          {money("returnRate", t("form.returnRate"))}
          {money("adCost", t("form.adCost"))}
          {money("otherCost", t("form.otherCost"))}
        </FormGrid>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm font-semibold">{t("form.automationLegend")}</legend>
        <Checkbox name="autoAdjust" defaultChecked={values.autoAdjust} label={t("form.autoAdjust")} description={t("form.autoAdjustHint")} />
        <Checkbox name="autoDeactivate" defaultChecked={values.autoDeactivate} label={t("form.autoDeactivate")} description={t("form.autoDeactivateHint")} />
        <Checkbox name="active" defaultChecked={values.active} label={t("form.active")} />
      </fieldset>

      <Field label={t("form.notes")} error={error("notes")}>
        <Textarea name="notes" defaultValue={values.notes} rows={3} maxLength={2000} />
      </Field>

      <TFormFooter
        result={result}
        pending={pending}
        submitLabel={creating ? t("form.create") : t("form.save")}
        success={creating ? t("form.created") : t("form.saved")}
        extra={
          cancelHref ? (
            <Link href={cancelHref} className={buttonVariants({ variant: "ghost" })}>
              {t("form.cancel")}
            </Link>
          ) : undefined
        }
      />
    </form>
  );
}

export function ExchangeRateForm({ action }: { action: TFormAction }) {
  const t = useAdminTranslations("pricing");
  const { result, pending, onSubmit, error } = useTAction(action, { resetOnSuccess: true });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormGrid>
        <Field label={t("rates.currencyLabel")} error={error("currency")} required>
          <Input name="currency" maxLength={3} autoComplete="off" spellCheck={false} className="uppercase" />
        </Field>
        <Field label={t("rates.rateLabel")} hint={t("rates.rateHint")} error={error("rate")} required>
          <Input name="rate" inputMode="decimal" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label={t("rates.noteLabel")} hint={t("rates.noteHint")} error={error("note")} required className="sm:col-span-2">
          <Input name="note" maxLength={300} autoComplete="off" />
        </Field>
      </FormGrid>
      <TFormFooter result={result} pending={pending} submitLabel={t("rates.save")} success={t("rates.saved")} />
    </form>
  );
}

export function SupplierTermsForm({ action, supplierOptions }: { action: TFormAction; supplierOptions: SelectOption[] }) {
  const t = useAdminTranslations("pricing");
  const { result, pending, onSubmit, error } = useTAction(action);
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormGrid>
        <Field label={t("suppliers.supplierLabel")} error={error("supplierId")} required>
          <Select name="supplierId" defaultValue="" placeholder={t("suppliers.supplierPlaceholder")} options={supplierOptions} />
        </Field>
        <Field label={t("suppliers.currencyLabel")} error={error("currency")} required>
          <Input name="currency" defaultValue="EUR" maxLength={3} autoComplete="off" spellCheck={false} className="uppercase" />
        </Field>
        <Field label={t("suppliers.shippingLabel")} hint={t("suppliers.blankHint")} error={error("shipping")}>
          <Input name="shipping" inputMode="decimal" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label={t("suppliers.feeLabel")} hint={t("suppliers.blankHint")} error={error("fee")}>
          <Input name="fee" inputMode="decimal" autoComplete="off" className="tabular-nums" />
        </Field>
      </FormGrid>
      <TFormFooter result={result} pending={pending} submitLabel={t("suppliers.save")} success={t("suppliers.saved")} />
    </form>
  );
}

export function DiscountForm({ action, value }: { action: TFormAction; value: string }) {
  const t = useAdminTranslations("pricing");
  const { result, pending, onSubmit, error } = useTAction(action);
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <Field label={t("discount.label")} error={error("discount")}>
        <Input name="discount" defaultValue={value} inputMode="decimal" autoComplete="off" className="tabular-nums" />
      </Field>
      <TFormFooter result={result} pending={pending} submitLabel={t("discount.save")} success={t("discount.saved")} />
    </form>
  );
}

export function PricingDefaultsForm({ action, values }: { action: TFormAction; values: { minProfit: string; minMargin: string; blockNegative: boolean } }) {
  const t = useAdminTranslations("pricing");
  const { result, pending, onSubmit, error } = useTAction(action);
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <Field label={t("defaults.minProfit")} error={error("minProfit")}>
        <Input name="minProfit" defaultValue={values.minProfit} inputMode="decimal" autoComplete="off" className="tabular-nums" />
      </Field>
      <Field label={t("defaults.minMargin")} error={error("minMargin")}>
        <Input name="minMargin" defaultValue={values.minMargin} inputMode="decimal" autoComplete="off" className="tabular-nums" />
      </Field>
      <Checkbox name="blockNegative" defaultChecked={values.blockNegative} label={t("defaults.blockNegative")} description={t("defaults.blockNegativeHint")} />
      <TFormFooter result={result} pending={pending} submitLabel={t("defaults.save")} success={t("defaults.saved")} />
    </form>
  );
}
