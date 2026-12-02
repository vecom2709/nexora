import { z } from "zod";
import { EU_COUNTRIES, SUPPORTED_LOCALES } from "@/lib/countries";
import type { ValidationKey } from "./validation-keys";

/**
 * Eingabepruefung der Formulare dieses Bereichs. Die Meldungen sind Schluessel (ValidationKey),
 * die das Formular uebersetzt. Die Module pruefen an ihrer Grenze erneut - hier geht es um
 * Fehlermeldungen am Feld.
 */
const key = (value: ValidationKey): ValidationKey => value;

const requiredText = (max: number) => z.string().trim().min(1, key("required")).max(max, key("too_long"));
const optionalText = (max: number) => z.string().trim().max(max, key("too_long"));

/** Optionales Feld mit Muster: leer ist erlaubt. */
const optionalPattern = (pattern: RegExp, message: ValidationKey, normalize: (value: string) => string = (value) => value) =>
  z
    .string()
    .trim()
    .transform(normalize)
    .refine((value) => value === "" || pattern.test(value), message);

export const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, key("required"))
  .max(254, key("too_long"))
  .pipe(z.email(key("email_invalid")));

/** Laenge in Zeichen (Codepoints), passend zur Passwortregel des Auth-Moduls. */
const codePoints = (value: string): number => [...value].length;

export function newPasswordField(minLength: number, maxLength: number) {
  return z
    .string()
    .min(1, key("required"))
    .refine((value) => value.length === 0 || codePoints(value) >= minLength, key("password_too_short"))
    .refine((value) => codePoints(value) <= maxLength, key("password_too_long"));
}

const currentPasswordField = z.string().min(1, key("required")).max(1000, key("too_long"));

export const loginSchema = z.object({
  email: emailField,
  password: currentPasswordField,
});

export const totpSchema = z.object({
  code: z
    .string()
    .transform((value) => value.replace(/\s+/g, ""))
    .refine((value) => /^\d{6}$/.test(value), key("code_invalid")),
});

export function registerSchema(minLength: number, maxLength: number) {
  return z
    .object({
      name: optionalText(120),
      email: emailField,
      password: newPasswordField(minLength, maxLength),
      passwordConfirm: z.string(),
      marketingConsent: z.boolean(),
    })
    .refine((data) => data.password === data.passwordConfirm, { path: ["passwordConfirm"], message: key("password_mismatch") });
}

export const forgotSchema = z.object({ email: emailField });

export function resetSchema(minLength: number, maxLength: number) {
  return z
    .object({
      token: z.string().min(1).max(200),
      password: newPasswordField(minLength, maxLength),
      passwordConfirm: z.string(),
    })
    .refine((data) => data.password === data.passwordConfirm, { path: ["passwordConfirm"], message: key("password_mismatch") });
}

export const tokenSchema = z.object({ token: z.string().min(1).max(200) });

export const profileSchema = z.object({
  name: optionalText(120),
  language: z.enum(SUPPORTED_LOCALES, key("invalid")),
  marketingConsent: z.boolean(),
});

export function changePasswordSchema(minLength: number, maxLength: number) {
  return z
    .object({
      currentPassword: currentPasswordField,
      newPassword: newPasswordField(minLength, maxLength),
      newPasswordConfirm: z.string(),
    })
    .refine((data) => data.newPassword === data.newPasswordConfirm, {
      path: ["newPasswordConfirm"],
      message: key("password_mismatch"),
    });
}

export const idSchema = z.object({ id: z.uuid(key("invalid")) });

const upper = (value: string) => value.toUpperCase();
const compactUpper = (value: string) => value.replace(/[\s.-]+/g, "").toUpperCase();

export const addressSchema = z.object({
  name: requiredText(120),
  company: optionalText(120),
  line1: requiredText(200),
  line2: optionalText(200),
  postalCode: z.string().trim().min(1, key("required")).min(2, key("postal_invalid")).max(16, key("postal_invalid")),
  city: requiredText(120),
  province: optionalText(40),
  country: z
    .string()
    .trim()
    .transform(upper)
    .refine((value) => (EU_COUNTRIES as readonly string[]).includes(value), key("country_invalid")),
  phone: optionalPattern(/^\+?[0-9 ()/.-]{5,30}$/, "phone_invalid"),
  vatNumber: optionalPattern(/^[A-Z]{2}[A-Z0-9+*]{2,14}$/, "vat_invalid", compactUpper),
  codiceFiscale: optionalPattern(/^([A-Z0-9]{16}|[0-9]{11})$/, "cf_invalid", compactUpper),
  sdiCode: optionalPattern(/^[A-Z0-9]{6,7}$/, "sdi_invalid", compactUpper),
  pec: z
    .string()
    .trim()
    .toLowerCase()
    .max(254, key("too_long"))
    .refine((value) => value === "" || z.email().safeParse(value).success, key("email_invalid")),
  isDefault: z.boolean(),
});

export const deleteAccountSchema = z.object({
  password: currentPasswordField,
  confirm: z.boolean().refine((value) => value, key("confirm_required")),
});
