"use client";

import { useLocale, useTranslations } from "next-intl";
import { ActionMessage, Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { useErrorMessage } from "@/components/ui/use-error-message";
import { Link } from "@/i18n/navigation";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import {
  forgotPasswordAction,
  loginAction,
  registerAction,
  resetPasswordAction,
  verifyEmailAction,
  verifyTotpAction,
} from "./auth-actions";
import { PasswordInput, useFieldErrors, useFormAction } from "./form-helpers";
import { ACCOUNT_ROUTES } from "./routes";

const linkClass = "rounded-xs font-medium text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover";

function withNext(path: string, next: string): string {
  return next === SHOP_ROUTES.account ? path : `${path}?next=${encodeURIComponent(next)}`;
}

/** Anmeldung mit E-Mail-Adresse und Passwort. `next` ist bereits serverseitig geprueft. */
export function LoginForm({ next }: { next: string }) {
  const ta = useTranslations("auth");
  const tc = useTranslations("common");
  const locale = useLocale();
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(loginAction);
  const error = useFieldErrors(state);

  return (
    <form {...formProps} className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="next" value={next} />
      <ActionMessage result={state} translate={translate} />
      <Field label={ta("fields.email")} error={error("email")} required>
        <Input name="email" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} />
      </Field>
      <div className="flex flex-col gap-2">
        <Field label={ta("fields.password")} error={error("password")} required>
          <PasswordInput name="password" autoComplete="current-password" />
        </Field>
        <p className="text-sm">
          <Link href={ACCOUNT_ROUTES.forgot} className={linkClass}>
            {ta("login.forgot")}
          </Link>
        </p>
      </div>
      <SubmitButton size="lg" fullWidth pending={pending} loadingLabel={tc("a11y.loading")}>
        {ta("login.submit")}
      </SubmitButton>
      <p className="text-center text-sm text-muted-foreground">
        {ta("login.noAccount")}{" "}
        <Link href={withNext(ACCOUNT_ROUTES.register, next)} className={linkClass}>
          {ta("login.registerLink")}
        </Link>
      </p>
    </form>
  );
}

/** Abfrage des zweiten Faktors fuer eine Sitzung, die nach der Passwortpruefung noch darauf wartet. */
export function TotpForm({ next }: { next: string }) {
  const ta = useTranslations("auth");
  const tc = useTranslations("common");
  const locale = useLocale();
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(verifyTotpAction);
  const error = useFieldErrors(state);

  return (
    <div className="flex flex-col gap-6">
      <form {...formProps} className="flex flex-col gap-5">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="next" value={next} />
        <ActionMessage result={state} translate={translate} />
        <Field label={ta("totp.code")} hint={ta("totp.hint")} error={error("code")} required>
          <Input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]*"
            maxLength={7}
            autoFocus
            className="text-center text-lg tracking-[0.4em] tabular-nums sm:text-lg"
          />
        </Field>
        <SubmitButton size="lg" fullWidth pending={pending} loadingLabel={tc("a11y.loading")}>
          {ta("totp.submit")}
        </SubmitButton>
      </form>
      {/* Anderes Konto: die wartende Sitzung wird ueber die Abmelde-Route beendet. */}
      <form method="post" action={ACCOUNT_ROUTES.logout} className="text-center">
        <input type="hidden" name="locale" value={locale} />
        <Button type="submit" variant="link">
          {ta("totp.cancel")}
        </Button>
      </form>
    </div>
  );
}

export type PasswordRules = { minLength: number; maxLength: number };

/** Sichtbare Passwortregeln; per aria-describedby mit dem Passwortfeld verknuepft. */
export function PasswordRuleList({ id, rules }: { id: string; rules: PasswordRules }) {
  const ta = useTranslations("auth");
  return (
    <ul id={id} className="list-disc space-y-1 pl-5 text-sm text-muted-foreground marker:text-subtle">
      <li>{ta("passwordRules.length", { min: rules.minLength, max: rules.maxLength })}</li>
      <li>{ta("passwordRules.notEmail")}</li>
      <li>{ta("passwordRules.tip")}</li>
    </ul>
  );
}

/** Registrierung eines Kundenkontos. Nach dem Absenden erscheint in jedem Fall derselbe Hinweis. */
export function RegisterForm({ next, rules }: { next: string; rules: PasswordRules }) {
  const ta = useTranslations("auth");
  const tc = useTranslations("common");
  const locale = useLocale();
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(registerAction);
  const error = useFieldErrors(state);

  if (state?.ok) {
    return (
      <Alert
        tone="success"
        live
        title={ta("register.successTitle")}
        action={
          <Button asChild variant="outline" size="sm">
            <Link href={withNext(ACCOUNT_ROUTES.login, next)}>{ta("register.toLogin")}</Link>
          </Button>
        }
      >
        <p>{ta("register.successText")}</p>
        <p className="mt-2 text-muted-foreground">{ta("register.successHint")}</p>
      </Alert>
    );
  }

  return (
    <form {...formProps} className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      <ActionMessage result={state} translate={translate} />
      <Field label={ta("fields.name")} error={error("name")} optionalLabel={tc("form.optional")}>
        <Input name="name" autoComplete="name" maxLength={120} />
      </Field>
      <Field label={ta("fields.email")} error={error("email")} required>
        <Input name="email" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} />
      </Field>
      <div className="flex flex-col gap-2">
        <Field label={ta("fields.newPassword")} error={error("password")} required>
          <PasswordInput name="password" autoComplete="new-password" aria-describedby="register-password-rules" />
        </Field>
        <PasswordRuleList id="register-password-rules" rules={rules} />
      </div>
      <Field label={ta("fields.passwordConfirm")} error={error("passwordConfirm")} required>
        <PasswordInput name="passwordConfirm" autoComplete="new-password" />
      </Field>
      <Checkbox name="marketingConsent" label={ta("register.marketing")} description={ta("register.marketingHint")} />
      <p className="text-sm text-muted-foreground">
        {ta.rich("register.privacy", {
          link: (chunks) => (
            <Link href={SHOP_ROUTES.legal.privacy} className={linkClass}>
              {chunks}
            </Link>
          ),
        })}
      </p>
      <SubmitButton size="lg" fullWidth pending={pending} loadingLabel={tc("a11y.loading")}>
        {ta("register.submit")}
      </SubmitButton>
      <p className="text-center text-sm text-muted-foreground">
        {ta("register.hasAccount")}{" "}
        <Link href={withNext(ACCOUNT_ROUTES.login, next)} className={linkClass}>
          {ta("register.loginLink")}
        </Link>
      </p>
    </form>
  );
}

/** Passwort vergessen: die Rueckmeldung verraet nicht, ob es zu der Adresse ein Konto gibt. */
export function ForgotPasswordForm() {
  const ta = useTranslations("auth");
  const tc = useTranslations("common");
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(forgotPasswordAction);
  const error = useFieldErrors(state);

  if (state?.ok) {
    return (
      <Alert
        tone="success"
        live
        title={ta("forgot.successTitle")}
        action={
          <Button asChild variant="outline" size="sm">
            <Link href={ACCOUNT_ROUTES.login}>{ta("forgot.backToLogin")}</Link>
          </Button>
        }
      >
        <p>{ta("forgot.successText")}</p>
        <p className="mt-2 text-muted-foreground">{ta("forgot.successHint")}</p>
      </Alert>
    );
  }

  return (
    <form {...formProps} className="flex flex-col gap-5">
      <ActionMessage result={state} translate={translate} />
      <Field label={ta("fields.email")} error={error("email")} required>
        <Input name="email" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} />
      </Field>
      <SubmitButton size="lg" fullWidth pending={pending} loadingLabel={tc("a11y.loading")}>
        {ta("forgot.submit")}
      </SubmitButton>
      <p className="text-center text-sm">
        <Link href={ACCOUNT_ROUTES.login} className={linkClass}>
          {ta("forgot.backToLogin")}
        </Link>
      </p>
    </form>
  );
}

/** Neues Passwort ueber den Link aus der Mail setzen. */
export function ResetPasswordForm({ token, rules }: { token: string; rules: PasswordRules }) {
  const ta = useTranslations("auth");
  const tc = useTranslations("common");
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(resetPasswordAction);
  const error = useFieldErrors(state);

  if (state?.ok) {
    return (
      <Alert
        tone="success"
        live
        title={ta("reset.successTitle")}
        action={
          <Button asChild size="sm">
            <Link href={ACCOUNT_ROUTES.login}>{ta("reset.toLogin")}</Link>
          </Button>
        }
      >
        {ta("reset.successText")}
      </Alert>
    );
  }

  const tokenRejected = state !== null && !state.ok && (state.code === "invalid_token" || state.code === "token_expired");

  return (
    <form {...formProps} className="flex flex-col gap-5">
      <input type="hidden" name="token" value={token} />
      <ActionMessage result={state} translate={translate} />
      {tokenRejected ? (
        <p className="text-sm">
          <Link href={ACCOUNT_ROUTES.forgot} className={linkClass}>
            {ta("reset.requestNew")}
          </Link>
        </p>
      ) : null}
      <div className="flex flex-col gap-2">
        <Field label={ta("fields.newPassword")} error={error("password")} required>
          <PasswordInput name="password" autoComplete="new-password" aria-describedby="reset-password-rules" />
        </Field>
        <PasswordRuleList id="reset-password-rules" rules={rules} />
      </div>
      <Field label={ta("fields.passwordConfirm")} error={error("passwordConfirm")} required>
        <PasswordInput name="passwordConfirm" autoComplete="new-password" />
      </Field>
      <SubmitButton size="lg" fullWidth pending={pending} loadingLabel={tc("a11y.loading")}>
        {ta("reset.submit")}
      </SubmitButton>
    </form>
  );
}

/** Bestaetigung der E-Mail-Adresse per Klick (kein automatisches Einloesen beim Seitenaufruf). */
export function VerifyEmailForm({ token, signedIn }: { token: string; signedIn: boolean }) {
  const ta = useTranslations("auth");
  const tc = useTranslations("common");
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(verifyEmailAction);

  if (state?.ok) {
    return (
      <Alert
        tone="success"
        live
        title={ta("verify.successTitle")}
        action={
          <Button asChild size="sm">
            <Link href={signedIn ? SHOP_ROUTES.account : ACCOUNT_ROUTES.login}>{signedIn ? ta("verify.toAccount") : ta("verify.toLogin")}</Link>
          </Button>
        }
      >
        {ta("verify.successText")}
      </Alert>
    );
  }

  return (
    <form {...formProps} className="flex flex-col gap-5">
      <input type="hidden" name="token" value={token} />
      <ActionMessage result={state} translate={translate} />
      {state !== null && !state.ok ? <p className="text-sm text-muted-foreground">{ta("verify.failedHint")}</p> : null}
      <SubmitButton size="lg" fullWidth pending={pending} loadingLabel={tc("a11y.loading")}>
        {ta("verify.submit")}
      </SubmitButton>
    </form>
  );
}
