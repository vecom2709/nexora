"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { createSupplierAction, updateSupplierAction } from "@/app/admin/(panel)/suppliers/actions";
import { ActionMessage, Badge, Button, Checkbox, Field, Input, RadioGroup, Select, Textarea, buttonVariants } from "@/components/ui";
import { fieldError } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { useOpsAction } from "./action-form";
import { opsErrorMessage } from "./error-text";
import { CREDENTIAL_MODES, SUPPLIER_TYPES, SYNC_INTERVALS, type CredentialMode, type SupplierTypeValue } from "./supplier-input";

/** Startwerte des Formulars - bewusst ohne Zugangsdaten (nur ob welche hinterlegt sind). */
export type SupplierFormValues = {
  id?: string;
  code: string;
  name: string;
  type: SupplierTypeValue;
  adapter: string;
  orderEmail: string;
  feedUrl: string;
  country: string;
  vatNumber: string;
  leadTimeDays: number;
  syncIntervalMinutes: number;
  autoForward: boolean;
  active: boolean;
  notes: string;
  hasCredentials: boolean;
};

export const EMPTY_SUPPLIER: SupplierFormValues = {
  code: "",
  name: "",
  type: "manual",
  adapter: "",
  orderEmail: "",
  feedUrl: "",
  country: "",
  vatNumber: "",
  leadTimeDays: 3,
  syncIntervalMinutes: 0,
  autoForward: false,
  active: true,
  notes: "",
  hasCredentials: false,
};

function Group({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-x-5 gap-y-4 border-t border-border pt-6 first:border-t-0 first:pt-0 md:grid-cols-2">
      <legend className="sr-only">{title}</legend>
      <div className="md:col-span-2">
        <p aria-hidden="true" className="text-sm font-semibold text-foreground">
          {title}
        </p>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </fieldset>
  );
}

export function SupplierForm({ values, adapters }: { values: SupplierFormValues; adapters: { key: string; label: string }[] }) {
  const isEdit = values.id !== undefined;
  const { state, formAction, onSubmit, pending } = useOpsAction(isEdit ? updateSupplierAction : createSupplierAction);
  const [type, setType] = useState<SupplierTypeValue>(values.type);
  const [credentialMode, setCredentialMode] = useState<CredentialMode>("keep");
  const error = (name: string) => fieldError(state, name);

  // Nach erfolgreichem Speichern die Eingabe der Zugangsdaten wieder schliessen (Anpassung waehrend des Renderns statt Effekt).
  const [handledState, setHandledState] = useState(state);
  if (state !== handledState) {
    setHandledState(state);
    if (state?.ok) setCredentialMode("keep");
  }

  const isFeed = type === "csv_feed" || type === "xml_feed";
  const hasCatalogSource = isFeed || type === "api";
  // Der aktuell gespeicherte Wert bleibt waehlbar, auch wenn er nicht in der Standardliste steht.
  const intervalOptions = SYNC_INTERVALS.some((o) => o.value === String(values.syncIntervalMinutes))
    ? [...SYNC_INTERVALS]
    : [...SYNC_INTERVALS, { value: String(values.syncIntervalMinutes), label: `Alle ${values.syncIntervalMinutes} Minuten` }];
  const credentialOptions = CREDENTIAL_MODES.filter((mode) => (values.hasCredentials ? true : mode.value !== "clear")).map((mode) =>
    mode.value === "keep" && !values.hasCredentials ? { value: mode.value, label: "Keine Zugangsdaten" } : { value: mode.value, label: mode.label },
  );

  return (
    <form action={formAction} onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      {isEdit ? <input type="hidden" name="id" value={values.id} /> : null}

      <Group title="Stammdaten">
        <Field label="Name" required error={error("name")}>
          <Input name="name" defaultValue={values.name} maxLength={200} autoComplete="off" />
        </Field>
        <Field label="Code" required error={error("code")} hint="Kurzes Kürzel, Bestandteil der Artikelnummern (z. B. ACME). Großschreibung erfolgt automatisch.">
          <Input name="code" defaultValue={values.code} maxLength={32} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
        </Field>
        <Field label="Land" error={error("country")} hint="ISO-Code mit zwei Buchstaben, z. B. IT oder DE." optionalLabel="optional">
          <Input name="country" defaultValue={values.country} maxLength={2} autoComplete="off" spellCheck={false} className="uppercase" />
        </Field>
        <Field label="USt-IdNr." error={error("vatNumber")} optionalLabel="optional">
          <Input name="vatNumber" defaultValue={values.vatNumber} maxLength={32} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Lieferzeit in Tagen" required error={error("leadTimeDays")} hint="Übliche Zeit bis zum Versand durch den Lieferanten.">
          <Input name="leadTimeDays" type="number" inputMode="numeric" min={0} max={365} step={1} defaultValue={values.leadTimeDays} />
        </Field>
        <div className="flex items-end pb-2">
          <Checkbox name="active" defaultChecked={values.active} label="Lieferant ist aktiv" description="Inaktive Lieferanten werden nicht automatisch synchronisiert." />
        </div>
      </Group>

      <Group title="Anbindung" description="Bestimmt, woher Artikel, Bestand und Einkaufspreise kommen.">
        <div className="md:col-span-2">
          <RadioGroup
            legend="Typ"
            name="type"
            variant="cards"
            required
            value={type}
            onValueChange={(value) => setType(value as SupplierTypeValue)}
            error={error("type")}
            options={SUPPLIER_TYPES.map((t) => ({ value: t.value, label: t.label, description: t.description }))}
            className="sm:grid sm:grid-cols-2"
          />
        </div>
        {type === "api" ? (
          <Field
            label="Adapter"
            required
            error={error("adapter")}
            hint={adapters.length === 0 ? "In dieser Installation ist kein API-Adapter registriert. Adapter werden im Code ergänzt (registerAdapter)." : undefined}
            className="md:col-span-2"
          >
            <Select name="adapter" defaultValue={values.adapter} placeholder="Bitte wählen" options={adapters.map((a) => ({ value: a.key, label: a.label }))} />
          </Field>
        ) : null}
        {isFeed ? (
          <Field
            label="Feed-URL"
            error={error("feedUrl")}
            hint="http(s)-Adresse der Datei. Ohne URL ist nur der Datei-Upload möglich. Zugangsdaten gehören nicht in die Adresse, sondern in den Abschnitt darunter."
            className="md:col-span-2"
          >
            <Input name="feedUrl" type="url" inputMode="url" defaultValue={values.feedUrl} maxLength={2000} autoComplete="off" spellCheck={false} placeholder="https://" />
          </Field>
        ) : (
          <input type="hidden" name="feedUrl" value={values.feedUrl} />
        )}
        {hasCatalogSource ? (
          <Field label="Automatische Synchronisation" error={error("syncIntervalMinutes")} hint="Wie oft Bestand und Preise abgeglichen werden.">
            <Select name="syncIntervalMinutes" defaultValue={String(values.syncIntervalMinutes)} options={intervalOptions} />
          </Field>
        ) : (
          <input type="hidden" name="syncIntervalMinutes" value="0" />
        )}
      </Group>

      <Group title="Bestellungen" description="Wie Lieferantenbestellungen nach einer bezahlten Kundenbestellung übermittelt werden.">
        <Field
          label="Bestell-E-Mail"
          error={error("orderEmail")}
          hint="An diese Adresse geht die Bestellung mit CSV-Anhang. Ohne Adresse (und ohne Adapter) wird manuell bestellt."
          optionalLabel="optional"
        >
          <Input name="orderEmail" type="email" inputMode="email" defaultValue={values.orderEmail} maxLength={254} autoComplete="off" spellCheck={false} />
        </Field>
        <div className="flex items-end pb-2">
          <Checkbox
            name="autoForward"
            defaultChecked={values.autoForward}
            label="Bestellungen automatisch übermitteln"
            description="Nach Zahlungseingang ohne manuelle Freigabe an den Lieferanten senden."
          />
        </div>
      </Group>

      <Group
        title="Zugangsdaten"
        description="Werden verschlüsselt gespeichert und nie wieder angezeigt. Für Feeds mit Anmeldung bzw. für API-Adapter."
      >
        <div className="flex flex-wrap items-center gap-2 md:col-span-2">
          <span className="text-sm text-muted-foreground">Aktueller Stand:</span>
          {values.hasCredentials ? <Badge tone="success">Zugangsdaten hinterlegt</Badge> : <Badge>Keine Zugangsdaten hinterlegt</Badge>}
        </div>
        <Field label={values.hasCredentials ? "Zugangsdaten ändern" : "Zugangsdaten hinterlegen"} className="md:col-span-2">
          <Select name="credentialMode" value={credentialMode} onChange={(event) => setCredentialMode(event.target.value as CredentialMode)} options={credentialOptions} />
        </Field>
        {credentialMode === "basic" ? (
          <>
            <Field label="Benutzername" required error={error("credUsername")}>
              <Input name="credUsername" autoComplete="off" spellCheck={false} maxLength={200} />
            </Field>
            <Field label="Passwort" required error={error("credPassword")}>
              <Input name="credPassword" type="password" autoComplete="new-password" maxLength={4000} />
            </Field>
          </>
        ) : null}
        {credentialMode === "bearer" ? (
          <Field label="Token" required error={error("credToken")} className="md:col-span-2">
            <Input name="credToken" type="password" autoComplete="new-password" maxLength={4000} />
          </Field>
        ) : null}
        {credentialMode === "header" ? (
          <>
            <Field label="Header-Name" required error={error("credHeaderName")} hint="z. B. X-Api-Key">
              <Input name="credHeaderName" autoComplete="off" spellCheck={false} maxLength={100} />
            </Field>
            <Field label="Header-Wert" required error={error("credHeaderValue")}>
              <Input name="credHeaderValue" type="password" autoComplete="new-password" maxLength={4000} />
            </Field>
          </>
        ) : null}
        {credentialMode === "custom" ? (
          <Field
            label="Schlüssel/Wert-Paare"
            required
            error={error("credCustom")}
            hint="Eine Zeile je Eintrag im Format schluessel=wert. Welche Schlüssel nötig sind, gibt der Adapter vor. Die Eingabe ersetzt alle bisherigen Zugangsdaten."
            className="md:col-span-2"
          >
            <Textarea name="credCustom" rows={4} autoComplete="off" spellCheck={false} className="font-mono" />
          </Field>
        ) : null}
        {credentialMode === "clear" ? (
          <p className="text-sm text-warning md:col-span-2">Beim Speichern werden die hinterlegten Zugangsdaten gelöscht.</p>
        ) : null}
      </Group>

      <Group title="Notizen">
        <Field label="Interne Notizen" error={error("notes")} optionalLabel="optional" className="md:col-span-2">
          <Textarea name="notes" defaultValue={values.notes} maxLength={5000} rows={4} />
        </Field>
      </Group>

      <ActionMessage result={state} success="Lieferant gespeichert." translate={opsErrorMessage} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={pending}>
          {isEdit ? "Änderungen speichern" : "Lieferant anlegen"}
        </Button>
        {isEdit ? null : (
          <Link href={ADMIN_ROUTES.suppliers} className={buttonVariants({ variant: "ghost" })}>
            Abbrechen
          </Link>
        )}
      </div>
    </form>
  );
}
