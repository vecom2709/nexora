"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ActionMessage } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { ConfirmButton, SubmitButton } from "@/components/ui/form-buttons";
import { Input, Select, Textarea } from "@/components/ui/input";
import { fieldError } from "@/lib/ui/action";
import { financeErrorMessage } from "./errors";
import { EXPENSE_CATEGORY_SUGGESTIONS } from "./expense-input";
import { money } from "./format";
import { parseAmountToCents } from "./inputs";
import { useFormAction, type FormAction } from "./use-form-action";

export type ExpenseFormValues = {
  id?: string;
  date: string;
  vendor: string;
  description: string;
  category: string;
  documentNumber: string;
  /** Betraege als Eingabetext, z. B. "123,45". */
  net: string;
  vat: string;
  vendorCountry: string;
};

export type ExpenseFormProps = {
  action: FormAction<{ id: string }>;
  values: ExpenseFormValues;
  countries: { value: string; label: string }[];
  /** Adresse der Liste; nach dem Speichern wird dorthin gewechselt. */
  listHref: string;
  today: string;
  submitLabel: string;
  savedNotice: "created" | "updated";
  /** Beim Bearbeiten: Pflichtfeld "Begruendung" fuer die Aenderungshistorie (Beschriftungen in der Verwaltungssprache). */
  reason?: { label: string; hint: string };
};

/** Formular fuer eine Ausgabe (Anlegen und Bearbeiten). Die Summe wird zur Kontrolle mitgerechnet; massgeblich ist der Server. */
export function ExpenseForm({ action, values, countries, listHref, today, submitLabel, savedNotice, reason }: ExpenseFormProps) {
  const router = useRouter();
  const [net, setNet] = useState(values.net);
  const [vat, setVat] = useState(values.vat);
  const { result, pending, onSubmit } = useFormAction(action, {
    onSuccess: () => router.push(`${listHref}?saved=${savedNotice}`),
  });

  const netCents = parseAmountToCents(net);
  const vatCents = vat.trim() === "" ? 0 : parseAmountToCents(vat);
  const total = netCents !== null && vatCents !== null ? money(netCents + vatCents) : "–";

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      {values.id ? <input type="hidden" name="id" value={values.id} /> : null}

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field label="Belegdatum" required error={fieldError(result, "date")}>
          <Input type="date" name="date" defaultValue={values.date} max={today} />
        </Field>
        <Field label="Belegnummer" optionalLabel="optional" hint="Rechnungs- oder Quittungsnummer des Lieferanten." error={fieldError(result, "documentNumber")}>
          <Input name="documentNumber" defaultValue={values.documentNumber} maxLength={100} autoComplete="off" />
        </Field>
        <Field label="Lieferant" required error={fieldError(result, "vendor")}>
          <Input name="vendor" defaultValue={values.vendor} maxLength={200} autoComplete="off" />
        </Field>
        <Field label="Land des Lieferanten" optionalLabel="optional" error={fieldError(result, "vendorCountry")}>
          <Select name="vendorCountry" defaultValue={values.vendorCountry} placeholder="Nicht angegeben" options={countries} />
        </Field>
        <Field label="Kategorie" required hint="Vorschlag wählen oder eigene Bezeichnung eingeben." error={fieldError(result, "category")}>
          <Input name="category" defaultValue={values.category} maxLength={100} list="expense-categories" autoComplete="off" />
        </Field>
        <datalist id="expense-categories">
          {EXPENSE_CATEGORY_SUGGESTIONS.map((category) => (
            <option key={category} value={category} />
          ))}
        </datalist>
        <Field label="Beschreibung" required className="sm:col-span-2" error={fieldError(result, "description")}>
          <Textarea name="description" defaultValue={values.description} maxLength={500} rows={3} />
        </Field>
      </div>

      <fieldset className="grid grid-cols-1 gap-5 rounded-xl border border-border p-5 sm:grid-cols-3">
        <legend className="px-1 text-sm font-semibold text-foreground">Beträge in Euro</legend>
        <Field label="Netto" required error={fieldError(result, "net")}>
          <Input name="net" value={net} onChange={(event) => setNet(event.target.value)} inputMode="decimal" autoComplete="off" placeholder="0,00" />
        </Field>
        <Field
          label="IVA"
          optionalLabel="optional"
          hint="Ausgewiesene Umsatzsteuer; leer = keine. Nur italienische IVA ist als Vorsteuer abziehbar; ausländische Umsatzsteuer (Lieferantenland außerhalb Italiens) wird in der IVA-Übersicht nur nachrichtlich ausgewiesen."
          error={fieldError(result, "vat")}
        >
          <Input name="vat" value={vat} onChange={(event) => setVat(event.target.value)} inputMode="decimal" autoComplete="off" placeholder="0,00" />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-foreground">Gesamt</span>
          <output aria-live="polite" className="flex h-11 items-center text-lg font-semibold text-foreground tabular-nums">
            {total}
          </output>
        </div>
      </fieldset>

      {reason ? (
        <Field label={reason.label} required hint={reason.hint} error={fieldError(result, "reason")}>
          <Textarea name="reason" maxLength={500} rows={2} required minLength={5} />
        </Field>
      ) : null}

      <div className="flex flex-col gap-3">
        <ActionMessage result={result} translate={financeErrorMessage} />
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
          <Link href={listHref} className={buttonVariants({ variant: "ghost" })}>
            Abbrechen
          </Link>
        </div>
      </div>
    </form>
  );
}

/** Loeschen einer Ausgabe mit Pflicht-Begruendung und Rueckfrage; nach Erfolg zurueck zur Liste. */
export function DeleteExpenseForm({
  action,
  id,
  listHref,
  reason,
}: {
  action: FormAction;
  id: string;
  listHref: string;
  reason: { label: string; hint: string };
}) {
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, {
    onSuccess: () => router.push(`${listHref}?saved=deleted`),
  });
  return (
    <form onSubmit={onSubmit} className="flex flex-col items-start gap-3">
      <input type="hidden" name="id" value={id} />
      <Field label={reason.label} required hint={reason.hint} error={fieldError(result, "reason")} className="w-full max-w-xl">
        <Textarea name="reason" maxLength={500} rows={2} required minLength={5} />
      </Field>
      <ConfirmButton
        variant="danger"
        size="sm"
        loading={pending}
        title="Ausgabe löschen?"
        description="Die Ausgabe wird entfernt; ihre Journalbuchung bleibt erhalten und wird per Gegenbuchung storniert. Die Änderungshistorie bleibt bestehen."
        confirmLabel="Endgültig löschen"
      >
        Ausgabe löschen
      </ConfirmButton>
      <ActionMessage result={result} translate={financeErrorMessage} />
    </form>
  );
}
