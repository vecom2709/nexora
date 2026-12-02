"use client";

import { useRouter } from "next/navigation";
import { ActionMessage } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { ConfirmButton } from "@/components/ui/form-buttons";
import { Input, Textarea } from "@/components/ui/input";
import { FormFooter } from "./form-parts";
import { centsToInput } from "./lib/forms";
import { commerceErrorMessage } from "./lib/labels";
import { useAdminAction, type FormAction } from "./use-admin-action";

/** Erstattung: Betrag (vorbelegt mit dem erstattbaren Rest) und Grund; vor dem Absenden wird nachgefragt. */
export function RefundForm({ action, orderId, refundableCents, live }: { action: FormAction; orderId: string; refundableCents: number; live: boolean }) {
  const router = useRouter();
  const { result, pending, onSubmit, error } = useAdminAction(action, {
    successMessage: "Erstattung angestoßen.",
    resetOnSuccess: true,
    onSuccess: () => router.refresh(),
  });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="orderId" value={orderId} />
      <Field
        label="Betrag in €"
        hint={`Erstattbar sind noch ${centsToInput(refundableCents)} €. Für eine Teilerstattung den Betrag anpassen.`}
        error={error("amount")}
        required
      >
        <Input name="amount" inputMode="decimal" autoComplete="off" defaultValue={centsToInput(refundableCents)} className="tabular-nums" />
      </Field>
      <Field label="Grund" hint="Wird intern gespeichert und an Stripe übergeben." error={error("reason")} required>
        <Textarea name="reason" rows={2} maxLength={500} />
      </Field>
      <ActionMessage
        result={result}
        success="Die Erstattung wurde an Stripe übergeben. Der Status wird aktualisiert, sobald Stripe sie bestätigt."
        translate={commerceErrorMessage}
      />
      <div>
        <ConfirmButton
          variant="danger"
          loading={pending}
          title="Erstattung auslösen?"
          description={
            live
              ? "Der Betrag wird über Stripe an die Kundin bzw. den Kunden zurückgezahlt. Das lässt sich nicht rückgängig machen."
              : "Stripe läuft im Testmodus: Es wird eine Test-Erstattung angelegt. Der Vorgang lässt sich nicht rückgängig machen."
          }
          confirmLabel="Erstatten"
        >
          Erstattung auslösen
        </ConfirmButton>
      </div>
    </form>
  );
}

/** Interne Notiz zur Bestellung (fuer Kundinnen und Kunden nicht sichtbar). */
export function OrderNoteForm({ action, orderId, note }: { action: FormAction; orderId: string; note: string }) {
  const { result, pending, onSubmit, error } = useAdminAction(action);
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="orderId" value={orderId} />
      <Field label="Interne Notiz" hideLabel hint="Nur in der Verwaltung sichtbar. Leer speichern entfernt die Notiz." error={error("note")}>
        <Textarea name="note" rows={4} maxLength={5000} defaultValue={note} />
      </Field>
      <FormFooter result={result} pending={pending} submitLabel="Notiz speichern" success="Notiz gespeichert." />
    </form>
  );
}

/** Stornieren mit optionalem Grund; die Kundin bzw. der Kunde erhaelt bei unbezahlten Bestellungen eine Stornomail. */
export function CancelOrderForm({ action, orderId, unpaid }: { action: FormAction; orderId: string; unpaid: boolean }) {
  const router = useRouter();
  const { result, pending, onSubmit, error } = useAdminAction(action, { successMessage: "Bestellung storniert.", onSuccess: () => router.refresh() });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="orderId" value={orderId} />
      <Field label="Stornogrund" optionalLabel="optional" error={error("reason")}>
        <Input name="reason" maxLength={200} autoComplete="off" />
      </Field>
      <ActionMessage result={result} success="Die Bestellung wurde storniert." translate={commerceErrorMessage} />
      <div>
        <ConfirmButton
          variant="outline"
          loading={pending}
          title="Bestellung stornieren?"
          description={
            unpaid
              ? "Die offene Zahlung wird geschlossen, der reservierte Bestand freigegeben und eine Stornomail versendet. Das lässt sich nicht rückgängig machen."
              : "Die vollständig erstattete Bestellung wird als storniert geführt. Das lässt sich nicht rückgängig machen."
          }
          confirmLabel="Stornieren"
        >
          Bestellung stornieren
        </ConfirmButton>
      </div>
    </form>
  );
}
