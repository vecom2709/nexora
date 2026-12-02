import "server-only";
import { z } from "zod";
import { EU_COUNTRIES, SUPPORTED_LOCALES, isEuCountry } from "@/lib/countries";
import { isValidCodiceFiscale, isValidPartitaIva } from "@/server/tax";
import { isIsoDate } from "./format";
import { isValidIban, parseAmountToCents, parsePercentToBp } from "./inputs";

/**
 * Formularschemata der Einstellungen. Eingabe sind die Textwerte aus FormData (bzw. Listen und Wahrheitswerte
 * fuer Mehrfachauswahl und Checkboxen); Ausgabe ist der Ausschnitt, der an updateSettings() geht.
 * Leere Stammdatenfelder sind erlaubt (der Shop laeuft auch unvollstaendig eingerichtet) - ist ein Feld
 * aber ausgefuellt, muss es formal stimmen.
 */

const optionalEmail = (message = "Bitte eine gültige E-Mail-Adresse eingeben.") =>
  z
    .string()
    .trim()
    .max(320, "Höchstens 320 Zeichen.")
    .refine((value) => value === "" || z.email().safeParse(value).success, message);

const text = (max: number) => z.string().trim().max(max, `Höchstens ${max} Zeichen.`);

/* ------------------------------------------------------------------ */
/* Shop                                                                */
/* ------------------------------------------------------------------ */

export const UNPAID_TIMEOUT_MIN = 15;
export const UNPAID_TIMEOUT_MAX = 14 * 24 * 60;

export const shopSettingsFormSchema = z
  .object({
    name: z.string().trim().min(1, "Bitte einen Shopnamen angeben.").max(100, "Höchstens 100 Zeichen."),
    defaultLocale: z.enum(SUPPORTED_LOCALES, "Bitte eine Standardsprache wählen."),
    locales: z.array(z.enum(SUPPORTED_LOCALES, "Unbekannte Sprache.")).min(1, "Mindestens eine Sprache muss aktiv sein."),
    supportEmail: optionalEmail(),
    shipToCountries: z
      .array(z.string().trim().toUpperCase().refine(isEuCountry, "Nur EU-Mitgliedstaaten sind möglich."))
      .min(1, "Mindestens ein Lieferland muss gewählt sein."),
    unpaidOrderTimeoutMinutes: z
      .string()
      .trim()
      .regex(/^\d{1,6}$/, "Bitte eine ganze Zahl in Minuten eingeben.")
      .transform(Number)
      .refine((n) => n >= UNPAID_TIMEOUT_MIN && n <= UNPAID_TIMEOUT_MAX, `Zwischen ${UNPAID_TIMEOUT_MIN} Minuten und ${UNPAID_TIMEOUT_MAX / 1440} Tagen.`),
  })
  .superRefine((value, ctx) => {
    if (!value.locales.includes(value.defaultLocale)) {
      ctx.addIssue({ code: "custom", path: ["defaultLocale"], message: "Die Standardsprache muss unter den aktiven Sprachen sein." });
    }
  })
  .transform((value) => ({
    ...value,
    // Feste Reihenfolge und keine Doppelten - unabhaengig davon, wie das Formular die Werte schickt.
    locales: SUPPORTED_LOCALES.filter((locale) => value.locales.includes(locale)),
    shipToCountries: EU_COUNTRIES.filter((country) => value.shipToCountries.includes(country)) as string[],
  }));

/* ------------------------------------------------------------------ */
/* Unternehmen                                                         */
/* ------------------------------------------------------------------ */

export const companySettingsFormSchema = z
  .object({
    legalName: text(200),
    vatNumber: z
      .string()
      .transform((value) => value.replace(/[\s.-]/g, "").toUpperCase().replace(/^IT/, ""))
      .refine((value) => value === "" || isValidPartitaIva(value), "Die Partita IVA ist nicht gültig (11 Ziffern, Prüfziffer stimmt nicht)."),
    codiceFiscale: z
      .string()
      .transform((value) => value.replace(/\s/g, "").toUpperCase())
      .refine((value) => value === "" || isValidCodiceFiscale(value), "Der Codice Fiscale ist nicht gültig (16 Zeichen bzw. 11 Ziffern, Prüfzeichen stimmt nicht)."),
    line1: text(200),
    postalCode: text(16),
    city: text(100),
    province: z
      .string()
      .trim()
      .toUpperCase()
      .refine((value) => value === "" || /^[A-Z]{2}$/.test(value), "Kürzel der Provinz mit zwei Buchstaben, z. B. BZ."),
    country: z.string().trim().toUpperCase().refine(isEuCountry, "Bitte einen EU-Mitgliedstaat wählen."),
    pec: optionalEmail("Bitte eine gültige PEC-Adresse eingeben."),
    email: optionalEmail(),
    phone: text(40).refine((value) => value === "" || /^\+?[0-9 ()/.-]{5,40}$/.test(value), "Bitte eine Telefonnummer eingeben, z. B. +39 0471 123456."),
    reaNumber: text(40),
    iban: z
      .string()
      .transform((value) => value.replace(/\s/g, "").toUpperCase())
      .refine((value) => value === "" || isValidIban(value), "Die IBAN ist nicht gültig (Prüfziffern stimmen nicht)."),
  })
  .superRefine((value, ctx) => {
    if (value.country === "IT" && value.postalCode !== "" && !/^\d{5}$/.test(value.postalCode)) {
      ctx.addIssue({ code: "custom", path: ["postalCode"], message: "Der CAP hat fünf Ziffern." });
    }
  })
  .transform((value) => ({
    legalName: value.legalName,
    vatNumber: value.vatNumber,
    codiceFiscale: value.codiceFiscale,
    address: { line1: value.line1, postalCode: value.postalCode, city: value.city, province: value.province, country: value.country },
    pec: value.pec,
    email: value.email,
    phone: value.phone,
    reaNumber: value.reaNumber,
    iban: value.iban,
  }));

/* ------------------------------------------------------------------ */
/* Steuern                                                             */
/* ------------------------------------------------------------------ */

const percentField = (opts: { min: number; max: number; message: string }) =>
  z
    .string()
    .trim()
    .transform((value, ctx) => {
      const bp = parsePercentToBp(value);
      if (bp === null || bp < opts.min || bp > opts.max) {
        ctx.addIssue({ code: "custom", message: opts.message });
        return z.NEVER;
      }
      return bp;
    });

const seriesField = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{1,8}$/, "1 bis 8 Zeichen, nur Buchstaben A–Z und Ziffern.");

export const taxSettingsFormSchema = z
  .object({
    regime: z.enum(["forfettario", "ordinario"], "Bitte ein Steuerregime wählen."),
    ossRegistered: z.boolean(),
    pricesIncludeVat: z.boolean(),
    forfettarioRevenueLimit: z
      .string()
      .trim()
      .transform((value, ctx) => {
        const cents = parseAmountToCents(value);
        if (cents === null || cents < 100) {
          ctx.addIssue({ code: "custom", message: "Bitte einen Betrag in Euro eingeben, z. B. 85000." });
          return z.NEVER;
        }
        return cents;
      }),
    forfettarioCoefficient: percentField({ min: 1, max: 10_000, message: "Bitte einen Prozentsatz zwischen 0,01 und 100 eingeben, z. B. 40." }),
    forfettarioSubstituteTax: percentField({ min: 0, max: 10_000, message: "Bitte einen Prozentsatz zwischen 0 und 100 eingeben, z. B. 15 oder 5." }),
    inpsRate: percentField({ min: 0, max: 10_000, message: "Bitte einen Prozentsatz zwischen 0 und 100 eingeben, z. B. 24,48." }),
    invoiceSeries: seriesField,
    creditNoteSeries: seriesField,
    receiptSeries: seriesField,
  })
  .superRefine((value, ctx) => {
    // Die Dokumentnummer ist je Nummernkreis und Jahr eindeutig - zwei Dokumentarten duerfen sich keinen Kreis teilen.
    const message = "Jede Dokumentart braucht einen eigenen Nummernkreis.";
    if (value.creditNoteSeries === value.invoiceSeries) ctx.addIssue({ code: "custom", path: ["creditNoteSeries"], message });
    if (value.receiptSeries === value.invoiceSeries || value.receiptSeries === value.creditNoteSeries) {
      ctx.addIssue({ code: "custom", path: ["receiptSeries"], message });
    }
  })
  .transform((value) => ({
    regime: value.regime,
    ossRegistered: value.ossRegistered,
    pricesIncludeVat: value.pricesIncludeVat,
    forfettarioRevenueLimitCents: value.forfettarioRevenueLimit,
    forfettarioCoefficientBp: value.forfettarioCoefficient,
    forfettarioSubstituteTaxBp: value.forfettarioSubstituteTax,
    inpsRateBp: value.inpsRate,
    invoiceSeries: value.invoiceSeries,
    creditNoteSeries: value.creditNoteSeries,
    receiptSeries: value.receiptSeries,
  }));

/* ------------------------------------------------------------------ */
/* Steuersaetze                                                        */
/* ------------------------------------------------------------------ */

export const VAT_CLASSES = ["standard", "reduced", "super_reduced", "zero"] as const;

export const vatRateFormSchema = z
  .object({
    country: z.string().trim().toUpperCase().refine(isEuCountry, "Bitte einen EU-Mitgliedstaat wählen."),
    vatClass: z.enum(VAT_CLASSES, "Bitte eine Steuerklasse wählen."),
    rate: percentField({ min: 0, max: 10_000, message: "Bitte einen Prozentsatz zwischen 0 und 100 eingeben, z. B. 22." }),
    validFrom: z.string().trim().refine(isIsoDate, "Bitte ein gültiges Datum wählen."),
  })
  .superRefine((value, ctx) => {
    if (value.vatClass === "zero" && value.rate !== 0) {
      ctx.addIssue({ code: "custom", path: ["rate"], message: "Die Klasse „Nullsatz“ hat immer 0 %." });
    }
  })
  .transform((value) => ({ country: value.country, vatClass: value.vatClass, rateBp: value.rate, validFrom: value.validFrom }));

/* ------------------------------------------------------------------ */
/* Rechtliches                                                         */
/* ------------------------------------------------------------------ */

export const legalSettingsFormSchema = z.object({
  withdrawalDays: z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, "Bitte eine ganze Zahl von Tagen eingeben.")
    .transform(Number)
    .refine((n) => n >= 14, "Die gesetzliche Mindestfrist beträgt 14 Tage.")
    .refine((n) => n <= 365, "Höchstens 365 Tage."),
  extraImprint: z.string().trim().max(5000, "Höchstens 5000 Zeichen."),
});

/* ------------------------------------------------------------------ */
/* Mein Konto                                                          */
/* ------------------------------------------------------------------ */

export const STAFF_PASSWORD_MIN = 12;

export const passwordFormSchema = z
  .object({
    currentPassword: z.string().min(1, "Bitte das aktuelle Passwort eingeben.").max(1000),
    newPassword: z
      .string()
      .max(200, "Höchstens 200 Zeichen.")
      .refine((value) => [...value].length >= STAFF_PASSWORD_MIN, `Mindestens ${STAFF_PASSWORD_MIN} Zeichen.`),
    confirmPassword: z.string().max(1000),
  })
  .superRefine((value, ctx) => {
    if (value.newPassword !== value.confirmPassword) {
      ctx.addIssue({ code: "custom", path: ["confirmPassword"], message: "Die beiden neuen Passwörter stimmen nicht überein." });
    }
    if (value.newPassword !== "" && value.newPassword === value.currentPassword) {
      ctx.addIssue({ code: "custom", path: ["newPassword"], message: "Das neue Passwort muss sich vom bisherigen unterscheiden." });
    }
  });

export const totpCodeSchema = z
  .string()
  .transform((value) => value.replace(/\s/g, ""))
  .refine((value) => /^\d{6}$/.test(value), "Bitte den sechsstelligen Code aus der App eingeben.");
