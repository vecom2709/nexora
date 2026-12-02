"use client";

import { useRouter } from "next/navigation";
import { ActionMessage } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { ConfirmButton, SubmitButton } from "@/components/ui/form-buttons";
import { Input, Select, Textarea } from "@/components/ui/input";
import { useAdminTranslations } from "@/i18n/admin-client";
import { useFieldError, useFinanceError } from "./finance-forms";
import { useFormAction, type FormAction } from "./use-form-action";

const DEADLINE_STATUSES = ["open", "prepared", "paid", "skipped"] as const;

/** Status und Notiz einer Frist (aufklappbar je Zeile). */
export function DeadlineStatusForm({ action, id, status, notes }: { action: FormAction; id: string; status: string; notes: string | null }) {
  const t = useAdminTranslations("taxes");
  const common = useAdminTranslations("common");
  const translate = useFinanceError();
  const fe = useFieldError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  return (
    <details>
      <summary className="cursor-pointer rounded-xs text-sm font-medium text-accent underline-offset-4 hover:underline">{t("deadlines.columns.actions")}</summary>
      <form onSubmit={onSubmit} className="mt-2 flex min-w-56 flex-col gap-2">
        <input type="hidden" name="id" value={id} />
        <Field label={t("deadlines.status")}>
          <Select name="status" defaultValue={status} options={DEADLINE_STATUSES.map((s) => ({ value: s, label: common(`status.taxDeadline.${s}`) }))} />
        </Field>
        <Field label={t("deadlines.notes")} error={fe(result, "notes")}>
          <Textarea name="notes" rows={2} maxLength={1000} defaultValue={notes ?? ""} />
        </Field>
        <SubmitButton pending={pending} size="sm" className="self-start">
          {t("deadlines.save")}
        </SubmitButton>
        <ActionMessage result={result} success={t("deadlines.saved")} translate={translate} />
      </form>
    </details>
  );
}

export function GenerateDeadlinesForm({ action, year }: { action: FormAction<{ created: number }>; year: number }) {
  const t = useAdminTranslations("taxes");
  const translate = useFinanceError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="year" value={year} />
      <SubmitButton pending={pending} size="sm" variant="outline">
        {t("deadlines.generate")}
      </SubmitButton>
      <ActionMessage result={result} success={result?.ok ? t("deadlines.generated", { count: result.data.created }) : undefined} translate={translate} />
    </form>
  );
}

export function PrepareF24Form({ action, defaultPeriod, detailBase }: { action: FormAction<{ draftId: string }>; defaultPeriod: string; detailBase: string }) {
  const t = useAdminTranslations("taxes");
  const translate = useFinanceError();
  const fe = useFieldError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: (data) => router.push(`${detailBase}/${data.draftId}`) });
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <Field label={t("f24.period")} required hint={t("f24.periodHint")} error={fe(result, "_form")} className="max-w-xs">
        <Input type="month" name="period" defaultValue={defaultPeriod} required />
      </Field>
      <SubmitButton pending={pending} className="self-start">
        {t("f24.prepare")}
      </SubmitButton>
      <ActionMessage result={result} success={t("f24.prepared")} translate={translate} />
    </form>
  );
}

export function ApproveF24Form({ action, draftId }: { action: FormAction; draftId: string }) {
  const t = useAdminTranslations("taxes");
  const common = useAdminTranslations("common");
  const translate = useFinanceError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <input type="hidden" name="draftId" value={draftId} />
      <ConfirmButton
        variant="primary"
        confirmVariant="primary"
        loading={pending}
        title={t("f24.approveConfirmTitle")}
        description={t("f24.approveConfirmText")}
        confirmLabel={t("f24.approve")}
        cancelLabel={common("actions.cancel")}
        closeLabel={common("actions.close")}
        className="self-start"
      >
        {t("f24.approve")}
      </ConfirmButton>
      <ActionMessage result={result} success={t("f24.approved")} translate={translate} />
    </form>
  );
}

export function MarkF24PaidForm({ action, draftId, today }: { action: FormAction; draftId: string; today: string }) {
  const t = useAdminTranslations("taxes");
  const translate = useFinanceError();
  const fe = useFieldError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <input type="hidden" name="draftId" value={draftId} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label={t("f24.paidAt")} required error={fe(result, "paidAt")}>
          <Input type="date" name="paidAt" defaultValue={today} max={today} required />
        </Field>
        <Field label={t("f24.paidNote")} error={fe(result, "note")}>
          <Input name="note" maxLength={500} />
        </Field>
      </div>
      <SubmitButton pending={pending} variant="outline" className="self-start">
        {t("f24.markPaid")}
      </SubmitButton>
      <ActionMessage result={result} success={t("f24.markedPaid")} translate={translate} />
    </form>
  );
}

export function TaxGeneralForm({
  action,
  values,
}: {
  action: FormAction;
  values: { ivaPeriodicity: "monthly" | "quarterly" | null; crossBorderReporting: boolean; inpsReduction35: boolean };
}) {
  const t = useAdminTranslations("taxes");
  const translate = useFinanceError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Field label={t("settings.general.ivaPeriodicity")} className="max-w-xs">
        <Select
          name="ivaPeriodicity"
          defaultValue={values.ivaPeriodicity ?? ""}
          options={[
            { value: "", label: t("settings.general.none") },
            { value: "monthly", label: t("settings.general.monthly") },
            { value: "quarterly", label: t("settings.general.quarterly") },
          ]}
        />
      </Field>
      <Checkbox
        name="crossBorderReporting"
        defaultChecked={values.crossBorderReporting}
        label={t("settings.general.crossBorder")}
        description={t("settings.general.crossBorderHint")}
      />
      <Checkbox name="inpsReduction35" defaultChecked={values.inpsReduction35} label={t("settings.general.reduction35")} description={t("settings.general.reduction35Hint")} />
      <SubmitButton pending={pending} className="self-start">
        {t("settings.general.save")}
      </SubmitButton>
      <ActionMessage result={result} success={t("settings.general.saved")} translate={translate} />
    </form>
  );
}

export function InpsParamsForm({ action, defaultYear }: { action: FormAction; defaultYear: number }) {
  const t = useAdminTranslations("taxes");
  const translate = useFinanceError();
  const fe = useFieldError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={t("settings.inps.year")} required error={fe(result, "year")}>
          <Input type="number" name="year" defaultValue={defaultYear} min={2000} max={2200} />
        </Field>
        <Field label={t("settings.inps.minimumIncome")} required error={fe(result, "minimumIncomeCents")}>
          <Input name="minimumIncome" inputMode="decimal" autoComplete="off" />
        </Field>
        <Field label={t("settings.inps.fixed")} required error={fe(result, "fixedContributionCents")}>
          <Input name="fixed" inputMode="decimal" autoComplete="off" />
        </Field>
        <Field label={t("settings.inps.rate")} required error={fe(result, "rateBp")}>
          <Input name="rate" inputMode="decimal" autoComplete="off" />
        </Field>
        <Field label={t("settings.inps.maxIncome")} hint={t("settings.inps.maxIncomeHint")} error={fe(result, "maxIncomeCents")}>
          <Input name="maxIncome" inputMode="decimal" autoComplete="off" />
        </Field>
        <Field label={t("settings.inps.source")} required hint={t("settings.inps.sourceHint")} error={fe(result, "source")}>
          <Input name="source" maxLength={300} autoComplete="off" />
        </Field>
      </div>
      <SubmitButton pending={pending} className="self-start">
        {t("settings.inps.save")}
      </SubmitButton>
      <ActionMessage result={result} success={t("settings.inps.saved")} translate={translate} />
    </form>
  );
}

export function RemoveInpsYearForm({ action, year }: { action: FormAction; year: number }) {
  const t = useAdminTranslations("taxes");
  const common = useAdminTranslations("common");
  const translate = useFinanceError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-1">
      <input type="hidden" name="year" value={year} />
      <ConfirmButton
        size="sm"
        variant="ghost"
        loading={pending}
        title={`${t("settings.inps.remove")} ${year}?`}
        confirmLabel={t("settings.inps.remove")}
        cancelLabel={common("actions.cancel")}
        closeLabel={common("actions.close")}
      >
        {t("settings.inps.remove")}
      </ConfirmButton>
      <ActionMessage result={result} translate={translate} />
    </form>
  );
}

export function IrpefParamsForm({ action, defaultYear }: { action: FormAction; defaultYear: number }) {
  const t = useAdminTranslations("taxes");
  const translate = useFinanceError();
  const fe = useFieldError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label={t("settings.irpef.year")} required error={fe(result, "year")}>
          <Input type="number" name="year" defaultValue={defaultYear} min={2000} max={2200} />
        </Field>
        <Field label={t("settings.irpef.source")} required error={fe(result, "source")}>
          <Input name="source" maxLength={300} autoComplete="off" />
        </Field>
        <Field label={t("settings.irpef.brackets")} required hint={t("settings.irpef.bracketsHint")} className="sm:col-span-2" error={fe(result, "brackets")}>
          <Textarea name="brackets" rows={4} spellCheck={false} />
        </Field>
      </div>
      <SubmitButton pending={pending} className="self-start">
        {t("settings.irpef.save")}
      </SubmitButton>
      <ActionMessage result={result} success={t("settings.irpef.saved")} translate={translate} />
    </form>
  );
}
