"use client";

import { useActionState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useFormAction } from "@/components/shop/account/form-helpers";
import { Alert } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { useErrorMessage } from "@/components/ui/use-error-message";
import type { ActionResult } from "@/lib/ui/action";
import { confirmNewsletterAction, subscribeNewsletterAction, unsubscribeAction } from "../actions";

type Action = (prev: ActionResult | null, formData: FormData) => Promise<ActionResult>;

function ErrorMessage({ state }: { state: ActionResult | null }) {
  const translate = useErrorMessage();
  return (
    <div role="alert" aria-live="assertive">
      {state && !state.ok && !state.fieldErrors ? <p className="rounded-md bg-danger-soft px-3 py-2.5 text-sm font-medium text-danger">{translate(state.code)}</p> : null}
    </div>
  );
}

export type NewsletterFormTexts = {
  emailLabel: string;
  consentLabel: string;
  privacyHint: string;
  privacyLink: string;
  submit: string;
  successTitle: string;
  successText: string;
  honeypot: string;
};

/**
 * Anmeldeformular mit ausdruecklicher (nicht vorausgewaehlter) Einwilligung und Honeypot gegen Bots.
 * Abgeschickt wird ueber useFormAction (onSubmit), damit die eingegebene E-Mail-Adresse bei einem Fehler
 * (z. B. fehlende Einwilligung) stehen bleibt; ein reines <form action> wuerde das Formular zuruecksetzen.
 */
export function NewsletterForm({ locale, privacyHref, texts }: { locale: string; privacyHref: string; texts: NewsletterFormTexts }) {
  const { state, pending, formProps } = useFormAction(subscribeNewsletterAction as Action);
  const translate = useErrorMessage();
  const tc = useTranslations("common");
  if (state?.ok) {
    return (
      <Alert tone="success" title={texts.successTitle} live>
        {texts.successText}
      </Alert>
    );
  }
  const emailError = state && !state.ok ? state.fieldErrors?.email : undefined;
  const consentError = state && !state.ok ? state.fieldErrors?.consent : undefined;
  const otherFieldError = state && !state.ok && state.fieldErrors && !emailError && !consentError;
  return (
    <form {...formProps} className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      <Field label={texts.emailLabel} required error={emailError ? translate("validation") : null}>
        <Input type="email" name="email" autoComplete="email" inputMode="email" maxLength={254} />
      </Field>
      <Checkbox name="consent" label={texts.consentLabel} error={consentError ? translate("consent_required") : null} />
      <p className="text-sm text-muted-foreground">
        {texts.privacyHint}{" "}
        <a href={privacyHref} className="font-medium text-foreground underline underline-offset-4">
          {texts.privacyLink}
        </a>
      </p>
      {/* Honeypot: fuer Menschen unsichtbar und nicht fokussierbar. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          {texts.honeypot}
          <input type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>
      {otherFieldError ? <p className="rounded-md bg-danger-soft px-3 py-2.5 text-sm font-medium text-danger">{translate("validation")}</p> : null}
      <ErrorMessage state={state} />
      <SubmitButton className="self-start" pending={pending} loadingLabel={tc("a11y.loading")}>
        {texts.submit}
      </SubmitButton>
    </form>
  );
}

/** Ein-Klick-Formular mit Token (Bestaetigung bzw. Abmeldung). */
function TokenForm({ action, token, button, success, variant }: { action: Action; token: string; button: string; success: ReactNode; variant?: "primary" | "outline" }) {
  const [state, formAction] = useActionState<ActionResult | null, FormData>(action, null);
  const tc = useTranslations("common");
  if (state?.ok) return <>{success}</>;
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <ErrorMessage state={state} />
      <SubmitButton className="self-start" variant={variant} loadingLabel={tc("a11y.loading")}>
        {button}
      </SubmitButton>
    </form>
  );
}

export function ConfirmForm({ token, button, successTitle, successText }: { token: string; button: string; successTitle: string; successText: string }) {
  return (
    <TokenForm
      action={confirmNewsletterAction as Action}
      token={token}
      button={button}
      success={
        <Alert tone="success" title={successTitle} live>
          {successText}
        </Alert>
      }
    />
  );
}

export function UnsubscribeForm({ token, button, successTitle, successText }: { token: string; button: string; successTitle: string; successText: string }) {
  return (
    <TokenForm
      action={unsubscribeAction as Action}
      token={token}
      button={button}
      variant="outline"
      success={
        <Alert tone="success" title={successTitle} live>
          {successText}
        </Alert>
      }
    />
  );
}
