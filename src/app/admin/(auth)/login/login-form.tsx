"use client";

import { ActionMessage } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { commerceErrorMessage } from "@/components/admin/commerce/lib/labels";
import { useAdminAction } from "@/components/admin/commerce/use-admin-action";
import { cancelLoginAction, loginAction, totpAction } from "./actions";

/** Schritt 1: E-Mail-Adresse und Passwort. */
export function LoginForm() {
  const { result, pending, onSubmit, error } = useAdminAction(loginAction);
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <Field label="E-Mail-Adresse" error={error("email")} required>
        <Input name="email" type="email" autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} autoFocus />
      </Field>
      <Field label="Passwort" error={error("password")} required>
        <Input name="password" type="password" autoComplete="current-password" />
      </Field>
      <ActionMessage result={result} translate={commerceErrorMessage} />
      <Button type="submit" loading={pending} loadingLabel="Anmeldung läuft …" fullWidth>
        Anmelden
      </Button>
    </form>
  );
}

/** Schritt 2: sechsstelliger Code aus der Authenticator-App. */
export function TotpForm() {
  const verify = useAdminAction(totpAction);
  const cancel = useAdminAction(cancelLoginAction);
  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={verify.onSubmit} noValidate className="flex flex-col gap-5">
        <Field label="Bestätigungscode" hint="Sechsstelliger Code aus Ihrer Authenticator-App." error={verify.error("code")} required>
          <Input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]*"
            maxLength={7}
            autoFocus
            className="text-center text-lg tracking-[0.4em] tabular-nums"
          />
        </Field>
        <ActionMessage result={verify.result} translate={commerceErrorMessage} />
        <Button type="submit" loading={verify.pending} loadingLabel="Code wird geprüft …" fullWidth>
          Bestätigen
        </Button>
      </form>
      <form onSubmit={cancel.onSubmit}>
        <Button type="submit" variant="ghost" loading={cancel.pending} fullWidth>
          Abbrechen und mit anderem Konto anmelden
        </Button>
      </form>
    </div>
  );
}
