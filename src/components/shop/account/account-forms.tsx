"use client";

import { useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ActionMessage } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { ConfirmButton, SubmitButton } from "@/components/ui/form-buttons";
import { Input, Select, type SelectOption } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useErrorMessage } from "@/components/ui/use-error-message";
import { Link } from "@/i18n/navigation";
import type { ActionResult } from "@/lib/ui/action";
import {
  changePasswordAction,
  deleteAccountAction,
  deleteAddressAction,
  logoutEverywhereAction,
  revokeSessionAction,
  saveAddressAction,
  setDefaultAddressAction,
  updateProfileAction,
} from "./account-actions";
import { resendVerificationAction } from "./auth-actions";
import { PasswordRuleList, type PasswordRules } from "./auth-forms";
import { PasswordInput, useFieldErrors, useFormAction } from "./form-helpers";
import { ACCOUNT_ROUTES } from "./routes";

/** Zeigt das Ergebnis einer kleinen Aktion (ohne eigenes Formularfeld) als Toast. */
function useResultToast(state: ActionResult<unknown> | null, successTitle: string): void {
  const { toast } = useToast();
  const translate = useErrorMessage();
  const seen = useRef<ActionResult<unknown> | null>(null);
  useEffect(() => {
    if (!state || seen.current === state) return;
    seen.current = state;
    if (state.ok) toast({ title: successTitle, tone: "success" });
    else toast({ title: translate(state.code), tone: "danger" });
  }, [state, successTitle, toast, translate]);
}

/* ------------------------------------------------------------------ */
/* Profil                                                              */
/* ------------------------------------------------------------------ */

export type ProfileFormProps = {
  name: string;
  email: string;
  language: string;
  marketingConsent: boolean;
  languages: SelectOption[];
  /** true direkt nach einem Sprachwechsel (Weiterleitung in die neue Sprache). */
  justSaved: boolean;
};

export function ProfileForm({ name, email, language, marketingConsent, languages, justSaved }: ProfileFormProps) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const locale = useLocale();
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(updateProfileAction);
  const error = useFieldErrors(state);
  const saved = state?.ok === true || (justSaved && state === null);

  return (
    <form {...formProps} className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      <ActionMessage result={saved ? { ok: true, data: null } : state} success={t("profile.saved")} translate={translate} />
      <Field label={t("profile.name")} error={error("name")} optionalLabel={tc("form.optional")}>
        <Input name="name" defaultValue={name} autoComplete="name" maxLength={120} />
      </Field>
      <Field label={t("profile.email")} hint={t("profile.emailHint")}>
        <Input name="email" type="email" value={email} readOnly autoComplete="email" />
      </Field>
      <Field label={t("profile.language")} hint={t("profile.languageHint")} error={error("language")} required>
        <Select name="language" defaultValue={language} options={languages} />
      </Field>
      <Checkbox
        name="marketingConsent"
        defaultChecked={marketingConsent}
        label={t("profile.marketing")}
        description={t("profile.marketingHint")}
      />
      <div>
        <SubmitButton pending={pending} loadingLabel={tc("a11y.loading")}>
          {tc("actions.save")}
        </SubmitButton>
      </div>
    </form>
  );
}

/** Bestaetigungsmail erneut anfordern. */
export function ResendVerificationButton() {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(resendVerificationAction);

  return (
    <form {...formProps} className="flex flex-col gap-3">
      <div>
        <SubmitButton variant="outline" size="sm" pending={pending} loadingLabel={tc("a11y.loading")} disabled={state?.ok === true}>
          {t("verification.resend")}
        </SubmitButton>
      </div>
      <ActionMessage result={state} success={t("verification.resent")} translate={translate} />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Sicherheit                                                          */
/* ------------------------------------------------------------------ */

export function ChangePasswordForm({ rules, email }: { rules: PasswordRules; email: string }) {
  const t = useTranslations("account");
  const ta = useTranslations("auth");
  const tc = useTranslations("common");
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(changePasswordAction);
  const error = useFieldErrors(state);
  const formRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} {...formProps} className="flex flex-col gap-5">
      {/* Hilft Passwortmanagern, den Eintrag dem Konto zuzuordnen. */}
      <input type="text" name="username" value={email} autoComplete="username" readOnly hidden />
      <ActionMessage result={state} success={t("security.passwordChanged")} translate={translate} />
      <Field label={t("security.currentPassword")} error={error("currentPassword")} required>
        <PasswordInput name="currentPassword" autoComplete="current-password" />
      </Field>
      <div className="flex flex-col gap-2">
        <Field label={ta("fields.newPassword")} error={error("newPassword")} required>
          <PasswordInput name="newPassword" autoComplete="new-password" aria-describedby="change-password-rules" />
        </Field>
        <PasswordRuleList id="change-password-rules" rules={rules} />
      </div>
      <Field label={ta("fields.passwordConfirm")} error={error("newPasswordConfirm")} required>
        <PasswordInput name="newPasswordConfirm" autoComplete="new-password" />
      </Field>
      <div>
        <SubmitButton pending={pending} loadingLabel={tc("a11y.loading")}>
          {t("security.changePassword")}
        </SubmitButton>
      </div>
    </form>
  );
}

export function RevokeSessionButton({ sessionId }: { sessionId: string }) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const { state, pending, formProps } = useFormAction(revokeSessionAction);
  useResultToast(state, t("security.sessionRevoked"));

  return (
    <form {...formProps}>
      <input type="hidden" name="id" value={sessionId} />
      <SubmitButton variant="outline" size="sm" pending={pending} loadingLabel={tc("a11y.loading")}>
        {t("security.revoke")}
      </SubmitButton>
    </form>
  );
}

export function LogoutEverywhereButton({ disabled }: { disabled: boolean }) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(logoutEverywhereAction);

  return (
    <form {...formProps} className="flex flex-col gap-3">
      <div>
        <ConfirmButton
          title={t("security.logoutAllTitle")}
          description={t("security.logoutAllText")}
          confirmLabel={t("security.logoutAll")}
          cancelLabel={tc("actions.cancel")}
          closeLabel={tc("actions.close")}
          loading={pending}
          loadingLabel={tc("a11y.loading")}
          disabled={disabled}
        >
          {t("security.logoutAll")}
        </ConfirmButton>
      </div>
      <ActionMessage
        result={state}
        success={state?.ok ? t("security.logoutAllDone", { count: state.data.count }) : undefined}
        translate={translate}
      />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Adressen                                                            */
/* ------------------------------------------------------------------ */

export type AddressFormValues = {
  id?: string;
  name: string;
  company: string;
  line1: string;
  line2: string;
  postalCode: string;
  city: string;
  province: string;
  country: string;
  phone: string;
  vatNumber: string;
  codiceFiscale: string;
  sdiCode: string;
  pec: string;
  isDefault: boolean;
};

export function AddressForm({ values, countries }: { values: AddressFormValues; countries: SelectOption[] }) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const locale = useLocale();
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(saveAddressAction);
  const error = useFieldErrors(state);
  const optional = tc("form.optional");

  return (
    <form {...formProps} className="flex flex-col gap-8">
      <input type="hidden" name="locale" value={locale} />
      {values.id ? <input type="hidden" name="id" value={values.id} /> : null}
      <ActionMessage result={state} translate={translate} />

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-6">
        <Field label={t("addresses.fields.name")} error={error("name")} required className="sm:col-span-3">
          <Input name="name" defaultValue={values.name} autoComplete="name" maxLength={120} />
        </Field>
        <Field label={t("addresses.fields.company")} error={error("company")} optionalLabel={optional} className="sm:col-span-3">
          <Input name="company" defaultValue={values.company} autoComplete="organization" maxLength={120} />
        </Field>
        <Field label={t("addresses.fields.line1")} error={error("line1")} required className="sm:col-span-6">
          <Input name="line1" defaultValue={values.line1} autoComplete="address-line1" maxLength={200} />
        </Field>
        <Field
          label={t("addresses.fields.line2")}
          hint={t("addresses.fields.line2Hint")}
          error={error("line2")}
          optionalLabel={optional}
          className="sm:col-span-6"
        >
          <Input name="line2" defaultValue={values.line2} autoComplete="address-line2" maxLength={200} />
        </Field>
        <Field label={t("addresses.fields.postalCode")} error={error("postalCode")} required className="sm:col-span-2">
          <Input name="postalCode" defaultValue={values.postalCode} autoComplete="postal-code" maxLength={16} />
        </Field>
        <Field label={t("addresses.fields.city")} error={error("city")} required className="sm:col-span-4">
          <Input name="city" defaultValue={values.city} autoComplete="address-level2" maxLength={120} />
        </Field>
        <Field
          label={t("addresses.fields.province")}
          hint={t("addresses.fields.provinceHint")}
          error={error("province")}
          optionalLabel={optional}
          className="sm:col-span-3"
        >
          <Input name="province" defaultValue={values.province} autoComplete="address-level1" maxLength={40} />
        </Field>
        <Field label={t("addresses.fields.country")} error={error("country")} required className="sm:col-span-3">
          <Select
            name="country"
            defaultValue={values.country}
            options={countries}
            placeholder={t("addresses.fields.countryPlaceholder")}
            autoComplete="country"
          />
        </Field>
        <Field
          label={t("addresses.fields.phone")}
          hint={t("addresses.fields.phoneHint")}
          error={error("phone")}
          optionalLabel={optional}
          className="sm:col-span-3"
        >
          <Input name="phone" type="tel" defaultValue={values.phone} autoComplete="tel" inputMode="tel" maxLength={30} />
        </Field>
      </div>

      <fieldset className="flex min-w-0 flex-col gap-5 rounded-xl border border-border p-5">
        <legend className="px-2 text-sm font-semibold text-foreground">{t("addresses.fiscal.title")}</legend>
        <p className="text-sm text-muted-foreground">{t("addresses.fiscal.text")}</p>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field label={t("addresses.fiscal.vatNumber")} hint={t("addresses.fiscal.vatNumberHint")} error={error("vatNumber")} optionalLabel={optional}>
            <Input name="vatNumber" defaultValue={values.vatNumber} autoCapitalize="characters" spellCheck={false} maxLength={20} />
          </Field>
          <Field
            label={t("addresses.fiscal.codiceFiscale")}
            hint={t("addresses.fiscal.codiceFiscaleHint")}
            error={error("codiceFiscale")}
            optionalLabel={optional}
          >
            <Input name="codiceFiscale" defaultValue={values.codiceFiscale} autoCapitalize="characters" spellCheck={false} maxLength={20} />
          </Field>
          <Field label={t("addresses.fiscal.sdiCode")} hint={t("addresses.fiscal.sdiCodeHint")} error={error("sdiCode")} optionalLabel={optional}>
            <Input name="sdiCode" defaultValue={values.sdiCode} autoCapitalize="characters" spellCheck={false} maxLength={10} />
          </Field>
          <Field label={t("addresses.fiscal.pec")} hint={t("addresses.fiscal.pecHint")} error={error("pec")} optionalLabel={optional}>
            <Input name="pec" type="email" defaultValue={values.pec} autoCapitalize="none" spellCheck={false} maxLength={254} />
          </Field>
        </div>
      </fieldset>

      <Checkbox name="isDefault" defaultChecked={values.isDefault} label={t("addresses.makeDefault")} description={t("addresses.makeDefaultHint")} />

      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending} loadingLabel={tc("a11y.loading")}>
          {tc("actions.save")}
        </SubmitButton>
        <Button asChild variant="ghost">
          <Link href={ACCOUNT_ROUTES.addresses}>{tc("actions.cancel")}</Link>
        </Button>
      </div>
    </form>
  );
}

/** Aktionen einer Adresskarte: als Standard festlegen und loeschen (mit Rueckfrage). */
export function AddressCardActions({ id, name, isDefault }: { id: string; name: string; isDefault: boolean }) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const makeDefault = useFormAction(setDefaultAddressAction);
  const remove = useFormAction(deleteAddressAction);
  useResultToast(makeDefault.state, t("addresses.defaultSet"));
  useResultToast(remove.state, t("addresses.deleted"));

  return (
    <>
      {isDefault ? null : (
        <form {...makeDefault.formProps}>
          <input type="hidden" name="id" value={id} />
          <SubmitButton variant="ghost" size="sm" pending={makeDefault.pending} loadingLabel={tc("a11y.loading")}>
            {t("addresses.setDefault")}
          </SubmitButton>
        </form>
      )}
      <form {...remove.formProps}>
        <input type="hidden" name="id" value={id} />
        <ConfirmButton
          variant="ghost"
          size="sm"
          title={t("addresses.deleteTitle")}
          description={t("addresses.deleteText", { name })}
          confirmLabel={tc("actions.delete")}
          cancelLabel={tc("actions.cancel")}
          closeLabel={tc("actions.close")}
          loading={remove.pending}
          loadingLabel={tc("a11y.loading")}
          aria-label={t("addresses.deleteLabel", { name })}
        >
          {tc("actions.delete")}
        </ConfirmButton>
      </form>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Datenschutz                                                         */
/* ------------------------------------------------------------------ */

/** Konto loeschen: Passwort, ausdrueckliche Bestaetigung und Rueckfrage im Dialog. */
export function DeleteAccountForm({ email }: { email: string }) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const locale = useLocale();
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(deleteAccountAction);
  const error = useFieldErrors(state);

  return (
    <form {...formProps} className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      <input type="text" name="username" value={email} autoComplete="username" readOnly hidden />
      <ActionMessage result={state} translate={translate} />
      <Field label={t("privacy.delete.password")} hint={t("privacy.delete.passwordHint")} error={error("password")} required>
        <PasswordInput name="password" autoComplete="current-password" />
      </Field>
      <Checkbox name="confirm" required label={t("privacy.delete.confirm")} error={error("confirm")} />
      <div>
        <ConfirmButton
          variant="danger"
          title={t("privacy.delete.dialogTitle")}
          description={t("privacy.delete.dialogText")}
          confirmLabel={t("privacy.delete.submit")}
          cancelLabel={tc("actions.cancel")}
          closeLabel={tc("actions.close")}
          loading={pending}
          loadingLabel={tc("a11y.loading")}
        >
          {t("privacy.delete.submit")}
        </ConfirmButton>
      </div>
    </form>
  );
}
