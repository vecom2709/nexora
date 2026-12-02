import { z } from "zod";

/**
 * Validierung des Kassenformulars - laeuft unveraendert im Browser (sofortige Rueckmeldung am Feld)
 * und in der Server Action (massgeblich). Fehlermeldungen sind SCHLUESSEL aus dem Namensraum
 * "checkout" unter "validation.<schluessel>"; die Oberflaeche uebersetzt sie.
 */

export const CUSTOMER_TYPES = ["b2c", "b2b"] as const;
/** Version des Einwilligungstextes in der Kasse (Nachweis bei MarketingModule.recordConsent); bei Textaenderung erhoehen. */
export const CHECKOUT_MARKETING_CONSENT_VERSION = "checkout-2026-12";
export const CUSTOMER_NOTE_MAX = 1000;

/** Postleitzahl-Formate, die eindeutig sind; andere Laender werden nur auf Laenge geprueft. */
export const POSTAL_CODE_PATTERNS: Readonly<Record<string, RegExp>> = {
  IT: /^\d{5}$/,
  DE: /^\d{5}$/,
  FR: /^\d{5}$/,
  ES: /^\d{5}$/,
  AT: /^\d{4}$/,
  BE: /^\d{4}$/,
  DK: /^\d{4}$/,
  LU: /^\d{4}$/,
  NL: /^\d{4}\s?[A-Za-z]{2}$/,
  PL: /^\d{2}-\d{3}$/,
  PT: /^\d{4}-\d{3}$/,
};

/** Codice fiscale: 16 Zeichen (natuerliche Person, inkl. Omocodia) oder 11 Ziffern (juristische Person). */
export const CODICE_FISCALE_PATTERN =
  /^(?:[A-Z]{6}[0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]|\d{11})$/;
/** Codice destinatario (SdI): 7 alphanumerische Zeichen. */
export const SDI_CODE_PATTERN = /^[A-Z0-9]{7}$/;
/** USt-IdNr. mit optionalem Laenderpraefix (wie im Checkout-Modul). */
export const VAT_NUMBER_PATTERN = /^(?:[A-Z]{2})?[A-Z0-9+*]{2,12}$/;
/** Partita IVA: 11 Ziffern, optional mit Praefix IT. */
export const VAT_NUMBER_IT_PATTERN = /^(?:IT)?\d{11}$/;

export function normalizeVatNumber(value: string): string {
  return value.toUpperCase().replace(/[\s.\-]/g, "");
}

/** Ergaenzt das Laenderpraefix (Griechenland: "EL"), falls nur die nationale Nummer angegeben wurde. */
export function withVatCountryPrefix(vatNumber: string, country: string): string {
  const normalized = normalizeVatNumber(vatNumber);
  if (normalized === "" || /^[A-Z]{2}/.test(normalized)) return normalized;
  const upper = country.toUpperCase();
  return `${upper === "GR" ? "EL" : upper}${normalized}`;
}

const text = (max: number) => z.string("required").trim().max(max, "tooLong");
const requiredText = (max: number) => z.string("required").trim().min(1, "required").max(max, "tooLong");

const addressFields = {
  name: requiredText(200),
  company: text(200),
  line1: requiredText(200),
  line2: text(200),
  postalCode: requiredText(20),
  city: requiredText(120),
  province: text(60),
  country: z
    .string("required")
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{2}$/, "required")),
  phone: text(40).refine((value) => value === "" || /^[+0-9][0-9 ()/.\-]{4,}$/.test(value), "phone"),
};

const addressSchema = z.object(addressFields);
export type CheckoutAddressValues = z.input<typeof addressSchema>;
type ParsedAddress = z.output<typeof addressSchema>;

export const EMPTY_ADDRESS: CheckoutAddressValues = {
  name: "",
  company: "",
  line1: "",
  line2: "",
  postalCode: "",
  city: "",
  province: "",
  country: "",
  phone: "",
};

type IssueSink = { addIssue: (issue: { code: "custom"; path: (string | number)[]; message: string }) => void };

function checkAddress(address: ParsedAddress, prefix: "shipping" | "billing", ctx: IssueSink): void {
  const pattern = POSTAL_CODE_PATTERNS[address.country];
  if (address.postalCode !== "" && pattern && !pattern.test(address.postalCode)) {
    ctx.addIssue({ code: "custom", path: [prefix, "postalCode"], message: address.country === "IT" ? "postalCodeIt" : "postalCode" });
  }
  // Italien: Provinzkuerzel ist Pflichtangabe (Zustellung und FatturaPA).
  if (address.country === "IT" && !/^[A-Za-z]{2}$/.test(address.province)) {
    ctx.addIssue({ code: "custom", path: [prefix, "province"], message: "provinceIt" });
  }
}

export type CheckoutSchemaOptions = {
  /** Laender, in die geliefert wird (settings.shop.shipToCountries). */
  shipToCountries: readonly string[];
};

/** Schema des gesamten Kassenformulars; die Lieferlaender kommen aus den Einstellungen. */
export function createCheckoutSchema({ shipToCountries }: CheckoutSchemaOptions) {
  const allowed = new Set(shipToCountries.map((country) => country.toUpperCase()));

  return z
    .object({
      email: z.string("required").trim().toLowerCase().min(1, "required").max(254, "tooLong").pipe(z.email("email")),
      customerType: z.enum(CUSTOMER_TYPES, "required"),
      shipping: addressSchema,
      billingSameAsShipping: z.boolean("required"),
      /** Wird nur ausgewertet, wenn billingSameAsShipping false ist. */
      billing: z.unknown().optional(),
      vatNumber: text(20).transform(normalizeVatNumber),
      codiceFiscale: text(20).transform((value) => value.toUpperCase().replace(/\s/g, "")),
      sdiCode: text(10).transform((value) => value.toUpperCase()),
      pec: text(254).transform((value) => value.toLowerCase()),
      invoiceRequested: z.boolean("required"),
      shippingRateId: z.string("shippingRequired").min(1, "shippingRequired").pipe(z.uuid("shippingRequired")),
      customerNote: text(CUSTOMER_NOTE_MAX),
      termsAccepted: z.boolean("termsRequired"),
      /** Freiwillige Werbeeinwilligung - nie vorangekreuzt, ohne Einfluss auf die Bestellung. */
      marketingConsent: z.boolean().optional().default(false),
    })
    .transform((data, ctx) => {
      if (!data.termsAccepted) ctx.addIssue({ code: "custom", path: ["termsAccepted"], message: "termsRequired" });

      checkAddress(data.shipping, "shipping", ctx);
      if (!allowed.has(data.shipping.country)) {
        ctx.addIssue({ code: "custom", path: ["shipping", "country"], message: "countryNotSupported" });
      }

      let billing: ParsedAddress = data.shipping;
      if (!data.billingSameAsShipping) {
        const parsed = addressSchema.safeParse(data.billing ?? {});
        if (parsed.success) {
          billing = parsed.data;
          checkAddress(billing, "billing", ctx);
        } else {
          for (const issue of parsed.error.issues) {
            ctx.addIssue({ code: "custom", path: ["billing", ...issue.path.map((part) => String(part))], message: issue.message });
          }
        }
      }

      const business = data.customerType === "b2b";
      const italianInvoice = billing.country === "IT";
      const companyPath = data.billingSameAsShipping ? "shipping" : "billing";

      if (business) {
        if (billing.company === "") ctx.addIssue({ code: "custom", path: [companyPath, "company"], message: "companyRequired" });
        if (data.vatNumber === "") {
          ctx.addIssue({ code: "custom", path: ["vatNumber"], message: "vatNumberRequired" });
        } else if (!(italianInvoice ? VAT_NUMBER_IT_PATTERN : VAT_NUMBER_PATTERN).test(data.vatNumber)) {
          ctx.addIssue({ code: "custom", path: ["vatNumber"], message: italianInvoice ? "vatNumberIt" : "vatNumber" });
        }
        // Italienische Unternehmen: die elektronische Rechnung braucht Codice destinatario oder PEC.
        if (italianInvoice && data.sdiCode === "" && data.pec === "") {
          ctx.addIssue({ code: "custom", path: ["sdiCode"], message: "sdiOrPecRequired" });
        }
      } else if (data.invoiceRequested && italianInvoice && data.codiceFiscale === "") {
        ctx.addIssue({ code: "custom", path: ["codiceFiscale"], message: "codiceFiscaleRequired" });
      }

      const fiscalFieldsRelevant = italianInvoice && (business || data.invoiceRequested);
      if (fiscalFieldsRelevant && data.codiceFiscale !== "" && !CODICE_FISCALE_PATTERN.test(data.codiceFiscale)) {
        ctx.addIssue({ code: "custom", path: ["codiceFiscale"], message: "codiceFiscale" });
      }
      const sdiRelevant = italianInvoice && business;
      if (sdiRelevant && data.sdiCode !== "" && !SDI_CODE_PATTERN.test(data.sdiCode)) {
        ctx.addIssue({ code: "custom", path: ["sdiCode"], message: "sdiCode" });
      }
      if (sdiRelevant && data.pec !== "" && !z.email().safeParse(data.pec).success) {
        ctx.addIssue({ code: "custom", path: ["pec"], message: "pec" });
      }

      const orNull = (value: string): string | null => (value === "" ? null : value);
      const snapshot = (address: ParsedAddress) => ({
        name: address.name,
        company: orNull(address.company),
        line1: address.line1,
        line2: orNull(address.line2),
        postalCode: address.postalCode,
        city: address.city,
        province: address.country === "IT" ? address.province.toUpperCase() : orNull(address.province),
        country: address.country,
        phone: orNull(address.phone),
      });

      // Nur die Angaben weitergeben, die zur gewaehlten Kundenart und zum Rechnungsland gehoeren.
      return {
        email: data.email,
        customerType: data.customerType,
        shippingAddress: snapshot(data.shipping),
        billingAddress: snapshot(billing),
        vatNumber: business ? orNull(data.vatNumber) : null,
        codiceFiscale: fiscalFieldsRelevant ? orNull(data.codiceFiscale) : null,
        sdiCode: sdiRelevant ? orNull(data.sdiCode) : null,
        pec: sdiRelevant ? orNull(data.pec) : null,
        invoiceRequested: business ? true : data.invoiceRequested,
        shippingRateId: data.shippingRateId,
        customerNote: orNull(data.customerNote),
        termsAccepted: data.termsAccepted,
        marketingConsent: data.marketingConsent,
      };
    });
}

export type CheckoutFormValues = {
  email: string;
  customerType: (typeof CUSTOMER_TYPES)[number];
  shipping: CheckoutAddressValues;
  billingSameAsShipping: boolean;
  billing: CheckoutAddressValues;
  vatNumber: string;
  codiceFiscale: string;
  sdiCode: string;
  pec: string;
  invoiceRequested: boolean;
  shippingRateId: string;
  customerNote: string;
  termsAccepted: boolean;
  /** Optional, Standard false (nicht vorangekreuzt). */
  marketingConsent?: boolean;
};

export type ValidCheckoutForm = z.output<ReturnType<typeof createCheckoutSchema>>;

/** Fehler je Feldpfad ("shipping.postalCode"); je Feld nur die erste Meldung. */
export function checkoutFieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.map(String).join(".") : "_form";
    if (!out[key]) out[key] = [issue.message];
  }
  return out;
}

/** Eingaben der Summenvorschau (quoteCheckoutAction). */
export const quoteInputSchema = z.object({
  shipToCountry: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{2}$/)),
  billingCountry: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{2}$/)),
  shippingRateId: z
    .string()
    .nullish()
    .transform((value) => (value && z.uuid().safeParse(value).success ? value : null)),
  customerType: z.enum(CUSTOMER_TYPES),
  vatNumber: z
    .string()
    .max(40)
    .nullish()
    .transform((value) => (value ? normalizeVatNumber(value) : "")),
});
export type QuoteInput = z.input<typeof quoteInputSchema>;
