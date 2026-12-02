"use client";

import { useRouter } from "next/navigation";
import { ActionMessage } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { ConfirmButton, SubmitButton } from "@/components/ui/form-buttons";
import { Input, Select, Textarea } from "@/components/ui/input";
import { useAdminTranslations } from "@/i18n/admin-client";
import { fieldError, type ActionResult } from "@/lib/ui/action";
import { useFormAction, type FormAction } from "./use-form-action";

/** Fehlertext in der Verwaltungssprache (Namensraum finance, Abschnitt errors). */
export function useFinanceError(): (code: string) => string {
  const t = useAdminTranslations("finance");
  return (code: string) => (t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.fallback"));
}

/** Feldfehler in der Verwaltungssprache: bekannte Codes aus errors.*, sonst ein allgemeiner Hinweis. */
export function useFieldError(): (result: ActionResult<unknown> | null, field: string) => string | undefined {
  const t = useAdminTranslations("finance");
  return (result, field) => {
    const message = fieldError(result, field);
    if (message === undefined) return undefined;
    return t.has(`errors.${message}`) ? t(`errors.${message}`) : t("errors.field_invalid");
  };
}

/** Storno einer Journalbuchung (Gegenbuchung) mit Pflicht-Begruendung; aufklappbar je Zeile. */
export function ReverseEntryForm({ action, entryId }: { action: FormAction<{ reversalId: string }>; entryId: string }) {
  const t = useAdminTranslations("finance");
  const translate = useFinanceError();
  const fe = useFieldError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  return (
    <details className="group">
      <summary className="cursor-pointer rounded-xs text-sm font-medium text-accent underline-offset-4 hover:underline">{t("journal.reverse.button")}</summary>
      <form onSubmit={onSubmit} className="mt-3 flex min-w-64 flex-col gap-3">
        <input type="hidden" name="entryId" value={entryId} />
        <Field label={t("journal.reverse.reason")} required hint={t("journal.reverse.reasonHint")} error={fe(result, "reason")}>
          <Textarea name="reason" rows={2} maxLength={300} required minLength={5} />
        </Field>
        <Field label={t("journal.reverse.date")} hint={t("journal.reverse.dateHint")} error={fe(result, "date")}>
          <Input type="date" name="date" />
        </Field>
        <div className="flex flex-col gap-2">
          <SubmitButton pending={pending} size="sm" variant="danger">
            {t("journal.reverse.submit")}
          </SubmitButton>
          <ActionMessage result={result} success={t("journal.reverse.success")} translate={translate} />
        </div>
      </form>
    </details>
  );
}

/** Manuelle Korrekturbuchung mit Belegzuordnung. */
export function CorrectionEntryForm({
  action,
  types,
  today,
}: {
  action: FormAction<{ entryId: string }>;
  types: { value: string; label: string }[];
  today: string;
}) {
  const t = useAdminTranslations("finance");
  const translate = useFinanceError();
  const fe = useFieldError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, {
    onSuccess: (_data, form) => {
      form.reset();
      router.refresh();
    },
  });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t("journal.correction.date")} required error={fe(result, "date")}>
          <Input type="date" name="date" defaultValue={today} />
        </Field>
        <Field label={t("journal.correction.type")} required error={fe(result, "type")}>
          <Select name="type" options={types} defaultValue={types[0]?.value} />
        </Field>
        <Field label={t("journal.correction.amount")} required hint={t("journal.correction.amountHint")} error={fe(result, "amountCents")}>
          <Input name="amount" inputMode="decimal" autoComplete="off" placeholder="-0,00" />
        </Field>
        <Field label={t("journal.correction.vat")} hint={t("journal.correction.vatHint")} error={fe(result, "vatCents")}>
          <Input name="vat" inputMode="decimal" autoComplete="off" placeholder="0,00" />
        </Field>
        <Field label={t("journal.correction.text")} required className="sm:col-span-2" error={fe(result, "description")}>
          <Input name="description" maxLength={400} autoComplete="off" />
        </Field>
        <Field label={t("journal.correction.reason")} required className="sm:col-span-2" hint={t("journal.reverse.reasonHint")} error={fe(result, "reason")}>
          <Input name="reason" maxLength={300} autoComplete="off" />
        </Field>
      </div>
      <fieldset className="grid grid-cols-1 gap-4 rounded-xl border border-border p-4 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="px-1 text-sm font-semibold text-foreground">{t("journal.correction.links")}</legend>
        <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-4">{t("journal.correction.linksHint")}</p>
        <Field label={t("journal.correction.invoiceId")} error={fe(result, "invoiceId")}>
          <Input name="invoiceId" autoComplete="off" spellCheck={false} />
        </Field>
        <Field label={t("journal.correction.expenseId")} error={fe(result, "expenseId")}>
          <Input name="expenseId" autoComplete="off" spellCheck={false} />
        </Field>
        <Field label={t("journal.correction.paymentId")} error={fe(result, "paymentId")}>
          <Input name="paymentId" autoComplete="off" spellCheck={false} />
        </Field>
        <Field label={t("journal.correction.orderId")} error={fe(result, "orderId")}>
          <Input name="orderId" autoComplete="off" spellCheck={false} />
        </Field>
      </fieldset>
      <div className="flex flex-col gap-2">
        <SubmitButton pending={pending} className="self-start">
          {t("journal.correction.submit")}
        </SubmitButton>
        <ActionMessage result={result} success={t("journal.correction.success")} translate={translate} />
      </div>
    </form>
  );
}

/** Monat sperren (mit Rueckfrage). */
export function LockPeriodForm({ action, year, month, periodLabel }: { action: FormAction; year: number; month: number; periodLabel: string }) {
  const t = useAdminTranslations("finance");
  const common = useAdminTranslations("common");
  const translate = useFinanceError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <input type="hidden" name="year" value={year} />
      <input type="hidden" name="month" value={month} />
      <label className="sr-only" htmlFor={`note-${year}-${month}`}>
        {t("periods.lock.note")}
      </label>
      <Input id={`note-${year}-${month}`} name="note" maxLength={500} placeholder={t("periods.lock.note")} className="h-9" />
      <ConfirmButton
        size="sm"
        variant="outline"
        loading={pending}
        title={t("periods.lock.confirmTitle", { period: periodLabel })}
        description={t("periods.lock.confirmText")}
        confirmLabel={t("periods.lock.button")}
        cancelLabel={common("actions.cancel")}
        closeLabel={common("actions.close")}
      >
        {t("periods.lock.button")}
      </ConfirmButton>
      <ActionMessage result={result} success={t("periods.lock.success")} translate={translate} />
    </form>
  );
}

/** Monat entsperren (nur owner) mit Pflicht-Begruendung. */
export function UnlockPeriodForm({ action, year, month }: { action: FormAction; year: number; month: number }) {
  const t = useAdminTranslations("finance");
  const translate = useFinanceError();
  const fe = useFieldError();
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  return (
    <details>
      <summary className="cursor-pointer rounded-xs text-sm font-medium text-accent underline-offset-4 hover:underline">{t("periods.unlock.button")}</summary>
      <form onSubmit={onSubmit} className="mt-2 flex min-w-56 flex-col gap-2">
        <input type="hidden" name="year" value={year} />
        <input type="hidden" name="month" value={month} />
        <Field label={t("periods.unlock.reason")} required hint={t("periods.unlock.reasonHint")} error={fe(result, "reason")}>
          <Textarea name="reason" rows={2} maxLength={300} required minLength={5} />
        </Field>
        <SubmitButton pending={pending} size="sm" variant="danger" className="self-start">
          {t("periods.unlock.button")}
        </SubmitButton>
        <ActionMessage result={result} success={t("periods.unlock.success")} translate={translate} />
      </form>
    </details>
  );
}
