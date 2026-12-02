"use client";

import { useState } from "react";
import { ActionMessage, Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { ConfirmButton, SubmitButton } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { fieldError } from "@/lib/ui/action";
import { financeErrorMessage } from "./errors";
import { useFormAction, type FormAction } from "./use-form-action";

/* ------------------------------------------------------------------ */
/* Passwort                                                            */
/* ------------------------------------------------------------------ */

export function PasswordForm({ action, minLength }: { action: FormAction; minLength: number }) {
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: (_data, form) => form.reset() });
  return (
    <form onSubmit={onSubmit} noValidate className="flex max-w-md flex-col gap-5">
      <Field label="Aktuelles Passwort" required error={fieldError(result, "currentPassword")}>
        <Input type="password" name="currentPassword" autoComplete="current-password" maxLength={1000} />
      </Field>
      <Field label="Neues Passwort" required hint={`Mindestens ${minLength} Zeichen. Eine lange Passphrase ist sicherer als ein kurzes Passwort mit Sonderzeichen.`} error={fieldError(result, "newPassword")}>
        <Input type="password" name="newPassword" autoComplete="new-password" maxLength={200} />
      </Field>
      <Field label="Neues Passwort wiederholen" required error={fieldError(result, "confirmPassword")}>
        <Input type="password" name="confirmPassword" autoComplete="new-password" maxLength={1000} />
      </Field>
      <div className="flex flex-col items-start gap-3">
        <ActionMessage result={result} translate={financeErrorMessage} success="Das Passwort wurde geändert. Alle anderen Sitzungen dieses Kontos wurden beendet." />
        <SubmitButton pending={pending}>Passwort ändern</SubmitButton>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Zwei-Faktor-Anmeldung                                               */
/* ------------------------------------------------------------------ */

/** Base32-Geheimnis in Vierergruppen - leichter abzutippen. */
function grouped(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

export type TotpPanelProps = {
  enabled: boolean;
  beginAction: FormAction<{ secret: string; otpauthUri: string }>;
  confirmAction: FormAction;
  disableAction: FormAction;
};

/**
 * Einrichten, Bestaetigen und Deaktivieren des zweiten Faktors (TOTP).
 * Das Geheimnis wird nur im Speicher dieser Seite gehalten und nach der Bestaetigung verworfen.
 */
export function TotpPanel({ enabled, beginAction, confirmAction, disableAction }: TotpPanelProps) {
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [justEnabled, setJustEnabled] = useState(false);
  const [justDisabled, setJustDisabled] = useState(false);

  const begin = useFormAction(beginAction, {
    onSuccess: (data) => {
      setSetup(data);
      setJustDisabled(false);
    },
  });
  const confirm = useFormAction(confirmAction, {
    onSuccess: () => {
      setSetup(null);
      setJustEnabled(true);
    },
  });
  const disable = useFormAction(disableAction, {
    onSuccess: (_data, form) => {
      form.reset();
      setJustEnabled(false);
      setJustDisabled(true);
    },
  });

  // Nach einer erfolgreichen Aktion gilt der neue Zustand sofort, auch bevor die Seite neu geladen ist.
  const active = justDisabled ? false : enabled || justEnabled;

  if (active) {
    return (
      <div className="flex flex-col gap-5">
        <Alert tone="success" live={justEnabled} title="Die Zwei-Faktor-Anmeldung ist aktiv">
          Bei jeder Anmeldung wird zusätzlich zum Passwort ein Code aus Ihrer Authenticator-App verlangt.
          {justEnabled ? " Alle anderen Sitzungen dieses Kontos wurden beendet." : ""}
        </Alert>
        <form onSubmit={disable.onSubmit} noValidate className="flex max-w-md flex-col gap-4">
          <h3 className="text-sm font-semibold text-foreground">Zwei-Faktor-Anmeldung deaktivieren</h3>
          <p className="text-sm text-muted-foreground">
            Nur nötig bei einem Gerätewechsel: deaktivieren und anschließend mit der neuen App neu einrichten. Ohne zweiten Faktor ist das Konto
            deutlich schlechter geschützt.
          </p>
          <Field label="Passwort zur Bestätigung" required error={fieldError(disable.result, "password")}>
            <Input type="password" name="password" autoComplete="current-password" maxLength={1000} />
          </Field>
          <div className="flex flex-col items-start gap-3">
            <ActionMessage result={disable.result} translate={financeErrorMessage} />
            <ConfirmButton
              variant="danger"
              size="sm"
              loading={disable.pending}
              title="Zwei-Faktor-Anmeldung deaktivieren?"
              description="Danach genügt wieder das Passwort allein. Das bisherige Geheimnis wird gelöscht; für eine erneute Einrichtung brauchen Sie einen neuen Eintrag in der App."
              confirmLabel="Deaktivieren"
            >
              Deaktivieren
            </ConfirmButton>
          </div>
        </form>
      </div>
    );
  }

  if (setup) {
    return (
      <div className="flex flex-col gap-6">
        <ol className="flex list-decimal flex-col gap-5 pl-5 text-sm text-foreground">
          <li>
            <p className="font-medium">Konto in der Authenticator-App anlegen</p>
            <p className="mt-1 text-muted-foreground">
              Öffnen Sie eine TOTP-App (z. B. Aegis, 2FAS, Google Authenticator, Microsoft Authenticator oder einen Passwortmanager) und wählen Sie
              „Schlüssel manuell eingeben“ – Typ „zeitbasiert“, 6 Ziffern, 30 Sekunden.
            </p>
            <div className="mt-3 flex flex-col gap-2 rounded-lg border border-border bg-muted p-4">
              <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Geheimer Schlüssel</span>
              <code aria-label={`Geheimer Schlüssel: ${setup.secret.split("").join(" ")}`} className="font-mono text-base font-semibold tracking-wider break-all text-foreground select-all">
                {grouped(setup.secret)}
              </code>
              <span className="text-xs text-muted-foreground">Leerzeichen dienen nur der Lesbarkeit und müssen nicht mit eingegeben werden.</span>
            </div>
            <p className="mt-3 text-muted-foreground">
              Auf einem Gerät mit installierter Authenticator-App können Sie den Eintrag auch direkt übernehmen:{" "}
              <a href={setup.otpauthUri} className="font-medium text-accent underline underline-offset-4">
                In Authenticator-App öffnen
              </a>
              .
            </p>
            <details className="mt-2 text-muted-foreground">
              <summary className="cursor-pointer rounded-xs text-sm underline-offset-4 hover:underline">otpauth-Adresse anzeigen</summary>
              <code className="mt-2 block rounded-md bg-muted p-3 font-mono text-xs break-all text-foreground select-all">{setup.otpauthUri}</code>
            </details>
          </li>
          <li>
            <p className="font-medium">Code aus der App eingeben</p>
            <form onSubmit={confirm.onSubmit} noValidate className="mt-3 flex max-w-xs flex-col gap-4">
              <Field label="Sechsstelliger Code" required error={fieldError(confirm.result, "code")}>
                <Input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} pattern="[0-9 ]*" className="font-mono tracking-widest" />
              </Field>
              <div className="flex flex-col items-start gap-3">
                <ActionMessage result={confirm.result} translate={financeErrorMessage} />
                <SubmitButton pending={confirm.pending}>Aktivieren</SubmitButton>
              </div>
            </form>
          </li>
        </ol>
        <Alert tone="warning" title="Schlüssel sicher aufbewahren">
          Der Schlüssel wird nur jetzt angezeigt. Wer ihn kennt, kann gültige Codes erzeugen – notieren Sie ihn höchstens an einem sicheren Ort (z. B.
          im Passwortmanager). Geht das Gerät verloren und ist der Schlüssel nicht gesichert, ist die Anmeldung mit diesem Konto nicht mehr
          möglich – ein Zurücksetzen des zweiten Faktors über die Oberfläche gibt es nicht.
        </Alert>
      </div>
    );
  }

  return (
    <form onSubmit={begin.onSubmit} className="flex flex-col items-start gap-4">
      {justDisabled ? (
        <Alert tone="warning" live title="Die Zwei-Faktor-Anmeldung wurde deaktiviert">
          Das Konto ist jetzt nur noch durch das Passwort geschützt.
        </Alert>
      ) : (
        <Alert tone="warning" title="Die Zwei-Faktor-Anmeldung ist nicht aktiv">
          Verwaltungskonten haben Zugriff auf Kundendaten, Bestellungen und Erstattungen. Richten Sie den zweiten Faktor ein, damit ein gestohlenes
          Passwort allein nicht genügt.
        </Alert>
      )}
      <SubmitButton pending={begin.pending}>Einrichtung starten</SubmitButton>
      <ActionMessage result={begin.result} translate={financeErrorMessage} />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Sitzungen                                                           */
/* ------------------------------------------------------------------ */

export function RevokeSessionForm({ action, sessionId, label }: { action: FormAction; sessionId: string; label: string }) {
  const { result, pending, onSubmit } = useFormAction(action);
  return (
    <form onSubmit={onSubmit} className="flex flex-col items-end gap-2">
      <input type="hidden" name="sessionId" value={sessionId} />
      <ConfirmButton
        size="sm"
        loading={pending}
        aria-label={label}
        title="Sitzung beenden?"
        description="Das betroffene Gerät wird sofort abgemeldet und muss sich neu anmelden."
        confirmLabel="Sitzung beenden"
      >
        Beenden
      </ConfirmButton>
      {result && !result.ok ? <ActionMessage result={result} translate={financeErrorMessage} /> : null}
    </form>
  );
}

export function RevokeOtherSessionsForm({ action, disabled }: { action: FormAction<{ removed: number }>; disabled: boolean }) {
  const { result, pending, onSubmit } = useFormAction(action);
  return (
    <form onSubmit={onSubmit} className="flex flex-col items-start gap-3">
      <ConfirmButton
        size="sm"
        variant="outline"
        loading={pending}
        disabled={disabled}
        title="Alle anderen Sitzungen beenden?"
        description="Alle anderen Geräte und Browser werden abgemeldet. Diese Sitzung bleibt bestehen."
        confirmLabel="Andere Sitzungen beenden"
      >
        Alle anderen Sitzungen beenden
      </ConfirmButton>
      <ActionMessage
        result={result}
        translate={financeErrorMessage}
        success={result?.ok ? (result.data.removed === 1 ? "1 Sitzung wurde beendet." : `${result.data.removed} Sitzungen wurden beendet.`) : undefined}
      />
    </form>
  );
}
