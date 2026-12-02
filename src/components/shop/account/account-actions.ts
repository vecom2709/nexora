"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { actionError, runAction, type ActionResult } from "@/lib/ui/action";
import { DomainError } from "@/server/contracts";
import {
  audit,
  changePassword,
  createAddress,
  deleteAddress,
  eraseUser,
  getUserAgent,
  login,
  logout,
  logoutAll,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  requireUser,
  revokeSession,
  setDefaultAddress,
  updateAddress,
  updateProfile,
  type AddressInput,
} from "@/server/auth";
import { setPreferredLocale } from "@/server/service";
import { checked, field, formLocale, limitByIp, limitByUser, withMappedErrors } from "./guard";
import { addressSchema, changePasswordSchema, deleteAccountSchema, idSchema, profileSchema } from "./validation";

type FormState<T = null> = ActionResult<T> | null;

const ACCOUNT_LAYOUT = "/[locale]/account";
const ADDRESS_ERRORS = { address_not_found: "not_found", address_not_saved: "internal", user_not_found: "unauthenticated" };
const USER_ERRORS = { user_not_found: "unauthenticated" };

function readAddress(formData: FormData): AddressInput {
  return addressSchema.parse({
    name: field(formData, "name"),
    company: field(formData, "company"),
    line1: field(formData, "line1"),
    line2: field(formData, "line2"),
    postalCode: field(formData, "postalCode"),
    city: field(formData, "city"),
    province: field(formData, "province"),
    country: field(formData, "country"),
    phone: field(formData, "phone"),
    vatNumber: field(formData, "vatNumber"),
    codiceFiscale: field(formData, "codiceFiscale"),
    sdiCode: field(formData, "sdiCode"),
    pec: field(formData, "pec"),
    isDefault: checked(formData, "isDefault"),
  });
}

/* ------------------------------------------------------------------ */
/* Profil                                                              */
/* ------------------------------------------------------------------ */

/** Name, Sprache und Werbeeinwilligung. Wechselt die Sprache, geht es in der neuen Sprache weiter. */
export async function updateProfileAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    const locale = formLocale(formData);
    await limitByIp("profile", 60, 15 * 60);
    await limitByUser("profile", user.id, 30, 15 * 60);
    const input = profileSchema.parse({
      name: field(formData, "name"),
      language: field(formData, "language"),
      marketingConsent: checked(formData, "marketingConsent"),
    });
    await withMappedErrors(USER_ERRORS, () =>
      updateProfile(user.id, {
        name: input.name === "" ? null : input.name,
        locale: input.language,
        marketingConsent: input.marketingConsent,
      }),
    );
    // Ausdruecklich gewaehlte Shop-Sprache (users.preferred_locale) fuer Kundenportal und Mails.
    await withMappedErrors(USER_ERRORS, () => setPreferredLocale(user.id, input.language));
    revalidatePath(ACCOUNT_LAYOUT, "layout");
    if (input.language !== locale) redirect(`/${input.language}/account/profile?saved=1`);
    return null;
  });
}

/* ------------------------------------------------------------------ */
/* Sicherheit                                                          */
/* ------------------------------------------------------------------ */

/** Passwort aendern; das Modul prueft das bisherige Passwort und beendet alle anderen Sitzungen. */
export async function changePasswordAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    await limitByIp("change-password", 20, 15 * 60);
    await limitByUser("change-password", user.id, 10, 15 * 60);
    const input = changePasswordSchema(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH).parse({
      currentPassword: field(formData, "currentPassword"),
      newPassword: field(formData, "newPassword"),
      newPasswordConfirm: field(formData, "newPasswordConfirm"),
    });
    await withMappedErrors(USER_ERRORS, () =>
      changePassword(user.id, { currentPassword: input.currentPassword, newPassword: input.newPassword }),
    );
    revalidatePath(ACCOUNT_LAYOUT, "layout");
    return null;
  });
}

/** Einzelne Sitzung (anderes Geraet) beenden. Die Sitzung muss dem angemeldeten Konto gehoeren. */
export async function revokeSessionAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    await limitByIp("sessions", 60, 15 * 60);
    await limitByUser("sessions", user.id, 40, 15 * 60);
    const { id } = idSchema.parse({ id: field(formData, "id") });
    const removed = await revokeSession(user.id, id);
    if (removed) await audit({ action: "auth.session_revoked", entity: "user", entityId: user.id, data: { sessionId: id }, actor: user });
    revalidatePath(ACCOUNT_LAYOUT, "layout");
    return null;
  });
}

/** Ueberall abmelden - die aktuelle Sitzung bleibt bestehen. */
export async function logoutEverywhereAction(_previous: FormState<{ count: number }>, _formData: FormData): Promise<ActionResult<{ count: number }>> {
  return runAction(async () => {
    const user = await requireUser();
    await limitByIp("sessions", 60, 15 * 60);
    await limitByUser("sessions", user.id, 40, 15 * 60);
    const count = await logoutAll(user.id, { keepCurrent: true });
    await audit({ action: "auth.logout_all", entity: "user", entityId: user.id, data: { sessions: count }, actor: user });
    revalidatePath(ACCOUNT_LAYOUT, "layout");
    return { count };
  });
}

/* ------------------------------------------------------------------ */
/* Adressen                                                            */
/* ------------------------------------------------------------------ */

/** Speichert eine neue (ohne id) oder bestehende Adresse (mit id) und kehrt zur Liste zurueck. */
export async function saveAddressAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  const locale = formLocale(formData);
  const result = await runAction(async () => {
    const user = await requireUser();
    await limitByIp("addresses", 60, 15 * 60);
    await limitByUser("addresses", user.id, 40, 15 * 60);
    const rawId = field(formData, "id");
    const input = readAddress(formData);
    if (rawId === "") {
      await withMappedErrors(ADDRESS_ERRORS, () => createAddress(user.id, input));
    } else {
      const { id } = idSchema.parse({ id: rawId });
      await withMappedErrors(ADDRESS_ERRORS, () => updateAddress(user.id, id, input));
    }
    revalidatePath(ACCOUNT_LAYOUT, "layout");
    redirect(`/${locale}/account/addresses?saved=1`);
  });
  if (!result.ok && result.code === "address_limit_reached") {
    const t = await getTranslations({ locale, namespace: "account" });
    return actionError("validation", { fieldErrors: { _form: [t("addresses.limitReached")] } });
  }
  return result;
}

export async function deleteAddressAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    await limitByIp("addresses", 60, 15 * 60);
    await limitByUser("addresses", user.id, 40, 15 * 60);
    const { id } = idSchema.parse({ id: field(formData, "id") });
    await withMappedErrors(ADDRESS_ERRORS, () => deleteAddress(user.id, id));
    revalidatePath(ACCOUNT_LAYOUT, "layout");
    return null;
  });
}

export async function setDefaultAddressAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    await limitByIp("addresses", 60, 15 * 60);
    await limitByUser("addresses", user.id, 40, 15 * 60);
    const { id } = idSchema.parse({ id: field(formData, "id") });
    await withMappedErrors(ADDRESS_ERRORS, () => setDefaultAddress(user.id, id));
    revalidatePath(ACCOUNT_LAYOUT, "layout");
    return null;
  });
}

/* ------------------------------------------------------------------ */
/* Datenschutz                                                         */
/* ------------------------------------------------------------------ */

/**
 * Konto loeschen (Art. 17 DSGVO) nach Passwortabfrage. Das Passwort wird ueber eine regulaere Anmeldung
 * geprueft (zaehlt Fehlversuche, sperrt bei Missbrauch); danach anonymisiert das Auth-Modul das Konto.
 * Bestellungen und Rechnungen bleiben wegen der Aufbewahrungspflicht erhalten.
 * Verwaltungskonten werden nicht hier, sondern in der Verwaltung entfernt.
 */
export async function deleteAccountAction(_previous: FormState, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    const locale = formLocale(formData);
    const ip = await limitByIp("delete-account", 10, 15 * 60);
    await limitByUser("delete-account", user.id, 5, 15 * 60);
    const input = deleteAccountSchema.parse({ password: field(formData, "password"), confirm: checked(formData, "confirm") });
    if (user.role !== "customer") throw new DomainError("forbidden", "Verwaltungskonten werden in der Verwaltung entfernt.");
    await login(user.email, input.password, { ip, userAgent: await getUserAgent() });
    await eraseUser(user.id, { actor: user });
    await logout();
    revalidatePath("/[locale]", "layout");
    redirect(`/${locale}/login?notice=deleted`);
  });
}
