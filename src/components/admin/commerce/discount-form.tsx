"use client";

import { useState } from "react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { FormFooter, FormGrid } from "./form-parts";
import { useAdminAction, type FormAction } from "./use-admin-action";

export type DiscountFormInitial = {
  id: string | null;
  code: string;
  type: "percent" | "fixed";
  /** Eingabewert passend zum Typ: Prozent ("12,5") oder Euro ("5,00"). */
  value: string;
  minOrder: string;
  /** Ortszeit des Unternehmenssitzes im Format von <input type="datetime-local">. */
  startsAt: string;
  endsAt: string;
  maxUses: string;
  active: boolean;
};

/** Rabattcode anlegen oder bearbeiten. */
export function DiscountForm({ action, values, cancelHref }: { action: FormAction; values: DiscountFormInitial; cancelHref: string }) {
  const { result, pending, onSubmit, error } = useAdminAction(action);
  const [type, setType] = useState(values.type);

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-8">
      {values.id ? <input type="hidden" name="id" value={values.id} /> : null}
      <FormGrid>
        <Field
          label="Code"
          hint="3 bis 40 Zeichen aus A–Z, 0–9, _ und -. Groß- und Kleinschreibung spielt keine Rolle."
          error={error("code")}
          required
          className="sm:col-span-2"
        >
          <Input
            name="code"
            defaultValue={values.code}
            maxLength={40}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="font-mono uppercase"
          />
        </Field>
        <Field label="Typ" error={error("type")} required>
          <Select
            name="type"
            value={type}
            onChange={(event) => setType(event.currentTarget.value === "fixed" ? "fixed" : "percent")}
            options={[
              { value: "percent", label: "Prozent vom Warenwert" },
              { value: "fixed", label: "Fester Betrag in €" },
            ]}
          />
        </Field>
        <Field
          label={type === "percent" ? "Wert in %" : "Wert in €"}
          hint={type === "percent" ? "Zum Beispiel 10 oder 12,5 (höchstens 100)." : "Dezimalzahl, z. B. 5,00."}
          error={error("value")}
          required
        >
          <Input
            // Beim Wechsel des Typs waere der alte Wert irrefuehrend (10 % ist nicht 10 €).
            key={type}
            name="value"
            defaultValue={type === values.type ? values.value : ""}
            inputMode="decimal"
            autoComplete="off"
            className="tabular-nums"
          />
        </Field>
        <Field label="Mindestbestellwert in €" optionalLabel="optional" hint="Leer = kein Mindestbestellwert." error={error("minOrder")}>
          <Input name="minOrder" defaultValue={values.minOrder} inputMode="decimal" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label="Maximale Nutzungen" optionalLabel="optional" hint="Leer = unbegrenzt." error={error("maxUses")}>
          <Input name="maxUses" defaultValue={values.maxUses} inputMode="numeric" autoComplete="off" className="tabular-nums" />
        </Field>
        <Field label="Gültig ab" optionalLabel="optional" hint="Ortszeit Italien. Leer = sofort." error={error("startsAt")}>
          <Input name="startsAt" type="datetime-local" defaultValue={values.startsAt} />
        </Field>
        <Field label="Gültig bis" optionalLabel="optional" hint="Ortszeit Italien. Leer = unbefristet." error={error("endsAt")}>
          <Input name="endsAt" type="datetime-local" defaultValue={values.endsAt} />
        </Field>
      </FormGrid>

      <Checkbox name="active" defaultChecked={values.active} label="Aktiv" description="Nur aktive Codes lassen sich im Warenkorb einlösen." />

      <FormFooter
        result={result}
        pending={pending}
        submitLabel={values.id ? "Änderungen speichern" : "Rabattcode anlegen"}
        extra={
          <Link href={cancelHref} className={buttonVariants({ variant: "ghost" })}>
            {values.id ? "Zurück zur Liste" : "Abbrechen"}
          </Link>
        }
      />
    </form>
  );
}
