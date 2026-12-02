"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runAction, type ActionResult } from "@/lib/ui/action";
import {
  getUserAgent,
  login,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  register,
  requestEmailVerification,
  requestPasswordReset,
  requireUser,
  resetPassword,
  verifyEmail,
  verifyTotp,
} from "@/server/auth";
import { mergeGuestWishlist } from "@/server/wishlist";
import { deleteWishlistToken, readWishlistToken } from "@/components/shop/product/wishlist-owner";
import { field, checked, formLocale, limitByIp, limitByUser, withMappedErrors } from "./guard";
import { localePath, safeNextPath } from "./next-path";
import { forgotSchema, loginSchema, registerSchema, resetSchema, tokenSchema, totpSchema } from "./validation";

type FormState<T = null> = ActionResult<T> | null;

/** Modulcodes ohne eigene Shop-Meldung -> bekannte Codes. */
const TOKEN_ERRORS = { invalid_input: "invalid_token" };
const TOTP_ERRORS = { invalid_totp: "mfa_invalid", totp_not_enabled: "forbidden" };

/**
 * Uebernimmt nach vollstaendiger Anmeldung die Gast-Wunschliste (Cookie) in das Kundenkonto und loescht das
 * Cookie. Ein Fehler verhindert die Anmeldung nicht; die Liste wird dann beim naechsten Aufruf uebernommen.
 * Bewusst nicht exportiert: jeder Export einer "use server"-Datei waere eine aufrufbare Server Action.
 */
async function adoptGuestWishlist(userId: string): Promise<void> {
  const token = await readWishlistToken();
  if (!token) return;
  try {
    await mergeGuestWishlist(token, userId);
    await deleteWishlistToken();
  } catch (err) {
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", msg: "wishlist_merge_failed", userId, error: err instanceof Error ? err.message : String(err) }));
  }
}

/**
 * Anmeldung. Bei Erfolg Weiterleitung auf das gepruefte Ziel; ist ein zweiter Faktor aktiv,
 * zurueck auf die Anmeldeseite, die dann die Code-Abfrage zeigt. Die Fehlermeldung ist fuer
 * unbekannte Adresse, falsches Passwort und gesperrtes Konto dieselbe (keine Konto-Enumeration).
 */
export async function loginAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const locale = formLocale(formData);
    const next = safeNextPath(formData.get("next"));
    const ip = await limitByIp("login", 20, 15 * 60);
    const input = loginSchema.parse({ email: field(formData, "email"), password: field(formData, "password") });
    const { user, mfaRequired } = await login(input.email, input.password, { ip, userAgent: await getUserAgent() });
    // Mit zweitem Faktor erst nach der Code-Pruefung (verifyTotpAction).
    if (!mfaRequired) await adoptGuestWishlist(user.id);
    revalidatePath("/[locale]", "layout");
    if (mfaRequired) redirect(`/${locale}/login?next=${encodeURIComponent(next)}`);
    redirect(localePath(locale, next));
  });
}

/** Zweiter Faktor fuer eine Sitzung, die nach der Passwortpruefung noch darauf wartet. */
export async function verifyTotpAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const locale = formLocale(formData);
    const next = safeNextPath(formData.get("next"));
    await limitByIp("totp", 20, 5 * 60);
    const input = totpSchema.parse({ code: field(formData, "code") });
    const user = await withMappedErrors(TOTP_ERRORS, () => verifyTotp(input.code));
    await adoptGuestWishlist(user.id);
    revalidatePath("/[locale]", "layout");
    redirect(localePath(locale, next));
  });
}

/**
 * Registrierung. Die Antwort ist unabhaengig davon, ob die Adresse schon registriert ist
 * (das Modul verschickt dann eine andere Mail); es wird keine Sitzung angelegt.
 */
export async function registerAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const locale = formLocale(formData);
    const ip = await limitByIp("register", 10, 60 * 60);
    const input = registerSchema(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH).parse({
      name: field(formData, "name"),
      email: field(formData, "email"),
      password: field(formData, "password"),
      passwordConfirm: field(formData, "passwordConfirm"),
      marketingConsent: checked(formData, "marketingConsent"),
    });
    await register(
      {
        email: input.email,
        password: input.password,
        name: input.name === "" ? null : input.name,
        locale,
        marketingConsent: input.marketingConsent,
      },
      { ip },
    );
    return null;
  });
}

/** Passwort vergessen: immer dieselbe Antwort, egal ob es das Konto gibt. */
export async function forgotPasswordAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const ip = await limitByIp("forgot", 8, 15 * 60);
    const input = forgotSchema.parse({ email: field(formData, "email") });
    await requestPasswordReset(input.email, { ip });
    return null;
  });
}

/** Neues Passwort ueber den Link aus der Mail setzen. Das Modul beendet dabei alle Sitzungen des Kontos. */
export async function resetPasswordAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const ip = await limitByIp("reset", 20, 15 * 60);
    const input = resetSchema(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH).parse({
      token: field(formData, "token"),
      password: field(formData, "password"),
      passwordConfirm: field(formData, "passwordConfirm"),
    });
    await withMappedErrors(TOKEN_ERRORS, () => resetPassword(input.token, input.password, { ip }));
    return null;
  });
}

/**
 * E-Mail-Adresse bestaetigen. Bewusst als Formular-POST und nicht beim Aufruf des Links:
 * Mailprogramme und Virenscanner rufen Links vorab ab und wuerden den Einmal-Link sonst verbrauchen.
 */
export async function verifyEmailAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    await limitByIp("verify-email", 20, 15 * 60);
    const parsed = tokenSchema.safeParse({ token: field(formData, "token") });
    await withMappedErrors(TOKEN_ERRORS, () => verifyEmail(parsed.success ? parsed.data.token : ""));
    revalidatePath("/[locale]/account", "layout");
    return null;
  });
}

/** Bestaetigungsmail erneut anfordern (angemeldet, Adresse noch nicht bestaetigt). */
export async function resendVerificationAction(_previous: FormState, _formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    await limitByIp("resend-verification", 10, 60 * 60);
    await limitByUser("resend-verification", user.id, 3, 60 * 60);
    await requestEmailVerification(user.id);
    return null;
  });
}
