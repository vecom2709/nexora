"use client";

import { useActionState } from "react";
import { ActionMessage } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { ConfirmButton, SubmitButton } from "@/components/ui/form-buttons";
import { Input, Select } from "@/components/ui/input";
import { fieldError, type ActionResult } from "@/lib/ui/action";
import { financeErrorMessage } from "./errors";

type Action<T = void> = (prev: ActionResult<T> | null, formData: FormData) => Promise<ActionResult<T>>;

export type InvoiceSdiPanelProps = {
  invoiceId: string;
  /** Aktueller SdI-Status des Dokuments. */
  sdiStatus: string;
  sdiIdentifier: string | null;
  hasXml: boolean;
  regenerateAction: Action<{ filename: string }>;
  markExportedAction: Action;
  setSdiResultAction: Action;
};

/**
 * Bedienelemente fuer den SdI-Ablauf eines Dokuments: XML (neu) erzeugen, als exportiert markieren,
 * Ergebnis der Uebermittlung erfassen. Welche Schritte moeglich sind, entscheidet am Ende das Modul.
 */
export function InvoiceSdiPanel({ invoiceId, sdiStatus, sdiIdentifier, hasXml, regenerateAction, markExportedAction, setSdiResultAction }: InvoiceSdiPanelProps) {
  const [regenerateState, regenerate] = useActionState(regenerateAction, null);
  const [exportState, markExported] = useActionState(markExportedAction, null);
  const [resultState, setResult] = useActionState(setSdiResultAction, null);

  const canRegenerate = !hasXml || sdiStatus === "pending" || sdiStatus === "rejected";
  const canMarkExported = hasXml && sdiStatus === "pending";
  const canSetResult = hasXml;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold text-foreground">1. XML erzeugen</h3>
        <p className="text-sm text-muted-foreground">
          {hasXml
            ? "Neu erzeugen ist nur nötig, wenn Stammdaten korrigiert wurden oder das SdI die Datei abgelehnt hat. Die Datei erhält dabei einen neuen Dateinamen."
            : "Für dieses Dokument liegt noch kein XML vor – meist, weil bei der Ausstellung Unternehmens- oder Kundendaten fehlten."}
        </p>
        <form action={regenerate} className="flex flex-col items-start gap-3">
          <input type="hidden" name="invoiceId" value={invoiceId} />
          {hasXml ? (
            <ConfirmButton
              size="sm"
              disabled={!canRegenerate}
              title="XML neu erzeugen?"
              description="Das bisherige XML wird ersetzt und erhält einen neuen Dateinamen. Der SdI-Status wird auf „Ausstehend“ zurückgesetzt, eine erfasste SdI-Kennung entfernt."
              confirmLabel="Neu erzeugen"
              confirmVariant="primary"
            >
              XML neu erzeugen
            </ConfirmButton>
          ) : (
            <SubmitButton size="sm" variant="secondary">
              XML erzeugen
            </SubmitButton>
          )}
          {!canRegenerate ? (
            <p className="text-sm text-muted-foreground">Bereits exportiert oder übermittelt – neu erzeugen ist erst nach einer Ablehnung möglich.</p>
          ) : null}
          <ActionMessage
            result={regenerateState}
            translate={financeErrorMessage}
            success={regenerateState?.ok ? `XML erzeugt: ${regenerateState.data.filename}` : undefined}
          />
        </form>
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold text-foreground">2. Als exportiert markieren</h3>
        <p className="text-sm text-muted-foreground">
          Nach dem Herunterladen des XML für den Upload im Portal „Fatture e Corrispettivi“ bzw. für Ihren Intermediär. Der Sammel-Export in der
          Rechnungsliste setzt diese Markierung automatisch.
        </p>
        <form action={markExported} className="flex flex-col items-start gap-3">
          <input type="hidden" name="invoiceId" value={invoiceId} />
          <SubmitButton size="sm" variant="outline" disabled={!canMarkExported}>
            Als exportiert markieren
          </SubmitButton>
          <ActionMessage result={exportState} translate={financeErrorMessage} success="Als exportiert markiert." />
        </form>
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold text-foreground">3. Ergebnis der Übermittlung erfassen</h3>
        <p className="text-sm text-muted-foreground">
          Tragen Sie ein, was das Portal bzw. der Intermediär zurückmeldet. Die Kennung ist der „Identificativo SdI“ aus der Empfangs- oder
          Zustellquittung.
        </p>
        <form action={setResult} className="flex flex-col gap-4">
          <input type="hidden" name="invoiceId" value={invoiceId} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Ergebnis" required error={fieldError(resultState, "status")}>
              <Select
                name="status"
                defaultValue={sdiStatus === "sent" || sdiStatus === "delivered" || sdiStatus === "rejected" ? sdiStatus : ""}
                placeholder="Bitte wählen"
                disabled={!canSetResult}
                options={[
                  { value: "sent", label: "Gesendet (an das SdI übermittelt)" },
                  { value: "delivered", label: "Zugestellt (ricevuta di consegna)" },
                  { value: "rejected", label: "Abgelehnt (notifica di scarto)" },
                ]}
              />
            </Field>
            <Field label="SdI-Kennung" optionalLabel="optional" hint="Leer lassen, um eine bereits erfasste Kennung zu behalten." error={fieldError(resultState, "identifier")}>
              <Input name="identifier" defaultValue={sdiIdentifier ?? ""} maxLength={100} autoComplete="off" inputMode="numeric" disabled={!canSetResult} />
            </Field>
          </div>
          <div className="flex flex-col items-start gap-3">
            <SubmitButton size="sm" disabled={!canSetResult}>
              Ergebnis speichern
            </SubmitButton>
            {!canSetResult ? <p className="text-sm text-muted-foreground">Erst möglich, wenn ein XML vorliegt.</p> : null}
            <ActionMessage result={resultState} translate={financeErrorMessage} success="Ergebnis gespeichert." />
          </div>
        </form>
      </div>
    </div>
  );
}
