"use client";

import { useState } from "react";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { RadioGroup } from "@/components/ui/checkbox";
import { useToast } from "@/components/ui/toast";
import { useAdminTranslations } from "@/i18n/admin-client";
import { FormGrid } from "@/components/admin/commerce/form-parts";
import { TActionButton, TFormFooter, useTAction, type TFormAction } from "./action-kit";

/* ------------------------------------------------------------------ */
/* GPSR                                                                */
/* ------------------------------------------------------------------ */

export type GpsrValues = {
  manufacturerName: string;
  manufacturerAddress: string;
  manufacturerEmail: string;
  euResponsibleName: string;
  euResponsibleAddress: string;
  euResponsibleEmail: string;
  ceMarking: "" | "yes" | "no";
  safetyDocUrl: string;
};

export function GpsrForm({ action, productId, values }: { action: TFormAction; productId: string; values: GpsrValues }) {
  const t = useAdminTranslations("products");
  const { result, pending, onSubmit, error } = useTAction(action);
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <input type="hidden" name="productId" value={productId} />
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-sm font-semibold text-foreground">{t("compliance.manufacturer")}</legend>
        <FormGrid>
          <Field label={t("compliance.fields.manufacturerName")} error={error("manufacturerName")}>
            <Input name="manufacturerName" defaultValue={values.manufacturerName} maxLength={200} autoComplete="off" />
          </Field>
          <Field label={t("compliance.fields.manufacturerEmail")} error={error("manufacturerEmail")}>
            <Input name="manufacturerEmail" defaultValue={values.manufacturerEmail} maxLength={254} autoComplete="off" spellCheck={false} />
          </Field>
          <Field
            label={t("compliance.fields.manufacturerAddress")}
            hint={t("compliance.fields.manufacturerAddressHint")}
            error={error("manufacturerAddress")}
            className="sm:col-span-2"
          >
            <Textarea name="manufacturerAddress" defaultValue={values.manufacturerAddress} rows={3} maxLength={1000} />
          </Field>
        </FormGrid>
      </fieldset>
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-1 text-sm font-semibold text-foreground">{t("compliance.euResponsible")}</legend>
        <p className="text-sm text-muted-foreground">{t("compliance.euResponsibleHint")}</p>
        <FormGrid>
          <Field label={t("compliance.fields.euResponsibleName")} error={error("euResponsibleName")}>
            <Input name="euResponsibleName" defaultValue={values.euResponsibleName} maxLength={200} autoComplete="off" />
          </Field>
          <Field label={t("compliance.fields.euResponsibleEmail")} error={error("euResponsibleEmail")}>
            <Input name="euResponsibleEmail" defaultValue={values.euResponsibleEmail} maxLength={254} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label={t("compliance.fields.euResponsibleAddress")} error={error("euResponsibleAddress")} className="sm:col-span-2">
            <Textarea name="euResponsibleAddress" defaultValue={values.euResponsibleAddress} rows={3} maxLength={1000} />
          </Field>
        </FormGrid>
      </fieldset>
      <FormGrid>
        <Field label={t("compliance.fields.ceMarking")} error={error("ceMarking")}>
          <Select
            name="ceMarking"
            defaultValue={values.ceMarking}
            options={[
              { value: "", label: t("compliance.fields.ceUnknown") },
              { value: "yes", label: t("compliance.fields.ceYes") },
              { value: "no", label: t("compliance.fields.ceNo") },
            ]}
          />
        </Field>
        <Field label={t("compliance.fields.safetyDocUrl")} hint={t("compliance.fields.safetyDocUrlHint")} error={error("safetyDocUrl")}>
          <Input name="safetyDocUrl" type="url" defaultValue={values.safetyDocUrl} maxLength={2048} autoComplete="off" spellCheck={false} />
        </Field>
      </FormGrid>
      <TFormFooter result={result} pending={pending} submitLabel={t("compliance.save")} success={t("compliance.saved")} />
    </form>
  );
}

export function ImageRightsForm({ action, productId, value }: { action: TFormAction; productId: string; value: "unknown" | "supplier_licensed" | "own" }) {
  const t = useAdminTranslations("products");
  const { result, pending, onSubmit } = useTAction(action);
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="productId" value={productId} />
      <RadioGroup
        name="imageRights"
        legend={t("compliance.imageRights.label")}
        defaultValue={value}
        options={(["unknown", "supplier_licensed", "own"] as const).map((key) => ({ value: key, label: t(`compliance.imageRights.${key}`) }))}
      />
      <TFormFooter result={result} pending={pending} submitLabel={t("compliance.imageRights.save")} success={t("compliance.saved")} />
    </form>
  );
}

export function SafetyTextForm({
  action,
  productId,
  locale,
  localeLabel,
  values,
}: {
  action: TFormAction;
  productId: string;
  locale: string;
  localeLabel: string;
  values: { safetyWarnings: string; careInstructions: string };
}) {
  const t = useAdminTranslations("products");
  const { result, pending, onSubmit, error } = useTAction(action);
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" lang={locale}>
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="locale" value={locale} />
      <Field label={t("compliance.safety.warnings", { locale: localeLabel })} error={error("safetyWarnings")}>
        <Textarea name="safetyWarnings" defaultValue={values.safetyWarnings} rows={5} maxLength={10_000} />
      </Field>
      <Field label={t("compliance.safety.care", { locale: localeLabel })} error={error("careInstructions")}>
        <Textarea name="careInstructions" defaultValue={values.careInstructions} rows={3} maxLength={10_000} />
      </Field>
      <TFormFooter result={result} pending={pending} submitLabel={t("compliance.safety.save")} success={t("compliance.saved")} />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Kalkulation                                                         */
/* ------------------------------------------------------------------ */

export function ApplyRulesButton({ action, productId }: { action: TFormAction; productId: string }) {
  const t = useAdminTranslations("products");
  const common = useAdminTranslations("common");
  const { toast } = useToast();
  return (
    <TActionButton
      action={action}
      fields={{ productId }}
      variant="outline"
      size="sm"
      confirm={{ title: t("calculation.applyRulesConfirm"), description: t("calculation.applyRulesHint"), confirmLabel: common("actions.apply"), cancelLabel: common("actions.cancel"), variant: "primary" }}
      onSuccess={(data) => {
        const d = data as { adjusted: number; deactivated: number };
        toast({ title: t("calculation.applyRulesDone", { adjusted: d.adjusted, deactivated: d.deactivated }), tone: "success" });
      }}
    >
      {t("calculation.applyRules")}
    </TActionButton>
  );
}

/* ------------------------------------------------------------------ */
/* Veroeffentlichung                                                   */
/* ------------------------------------------------------------------ */

export function RequestPublishButton({ action, productId }: { action: TFormAction; productId: string }) {
  const t = useAdminTranslations("products");
  const { toast } = useToast();
  return (
    <TActionButton
      action={action}
      fields={{ productId }}
      variant="primary"
      fullWidth
      onSuccess={(data) => {
        const d = data as { state: string; published: boolean; failures: string[] };
        if (d.published) toast({ title: t("publish.published"), tone: "success" });
        else if (d.state === "pending" && d.failures.length === 0) toast({ title: t("publish.requested"), tone: "success" });
        else toast({ title: t("publish.notPublished"), tone: "danger" });
      }}
    >
      {t("publish.request")}
    </TActionButton>
  );
}

export function ApproveForm({ action, productId }: { action: TFormAction; productId: string }) {
  const t = useAdminTranslations("products");
  const common = useAdminTranslations("common");
  const { toast } = useToast();
  const { result, pending, onSubmit, error } = useTAction(action, {
    onSuccess: (data) => {
      const d = data as { published: boolean };
      toast({ title: d.published ? t("publish.published") : t("publish.approvedNotPublished"), tone: "success" });
    },
  });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <input type="hidden" name="productId" value={productId} />
      <Field label={t("publish.approveNote")} optionalLabel={common("form.optional")} error={error("note")}>
        <Textarea name="note" rows={2} maxLength={1000} />
      </Field>
      <TFormFooter result={result} pending={pending} submitLabel={t("publish.approve")} success={t("publish.approved")} />
    </form>
  );
}

export function RejectForm({ action, productId }: { action: TFormAction; productId: string }) {
  const t = useAdminTranslations("products");
  const [open, setOpen] = useState(false);
  const { result, pending, onSubmit, error } = useTAction(action, { successMessage: t("publish.rejected") });
  if (!open) {
    return (
      <button type="button" className="self-start text-sm font-medium text-danger underline-offset-4 hover:underline" onClick={() => setOpen(true)} aria-expanded={false}>
        {t("publish.reject")}
      </button>
    );
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <input type="hidden" name="productId" value={productId} />
      <Field label={t("publish.rejectReason")} hint={t("publish.rejectReasonHint")} error={error("reason")} required>
        <Textarea name="reason" rows={3} maxLength={1000} autoFocus />
      </Field>
      <TFormFooter result={result} pending={pending} submitLabel={t("publish.reject")} success={t("publish.rejected")} />
    </form>
  );
}

