import { describe, expect, it } from "vitest";
import {
  checkoutFieldErrors,
  createCheckoutSchema,
  EMPTY_ADDRESS,
  quoteInputSchema,
  withVatCountryPrefix,
  type CheckoutAddressValues,
  type CheckoutFormValues,
} from "./schema";

const RATE_ID = "0b6f3c1e-2a4d-4a8e-9a3b-7f1f2f3a4b5c";
const schema = createCheckoutSchema({ shipToCountries: ["IT", "DE", "FR", "NL"] });

const italianAddress: CheckoutAddressValues = {
  name: "Giulia Bianchi",
  company: "",
  line1: "Via Dante 12",
  line2: "",
  postalCode: "20121",
  city: "Milano",
  province: "mi",
  country: "it",
  phone: "",
};

const germanAddress: CheckoutAddressValues = {
  name: "Jonas Weber",
  company: "",
  line1: "Lindenstraße 4",
  line2: "",
  postalCode: "10115",
  city: "Berlin",
  province: "",
  country: "DE",
  phone: "+49 30 1234567",
};

function form(overrides: Partial<CheckoutFormValues> = {}): CheckoutFormValues {
  return {
    email: "  Kundin@Example.com ",
    customerType: "b2c",
    shipping: italianAddress,
    billingSameAsShipping: true,
    billing: { ...EMPTY_ADDRESS },
    vatNumber: "",
    codiceFiscale: "",
    sdiCode: "",
    pec: "",
    invoiceRequested: false,
    shippingRateId: RATE_ID,
    customerNote: "",
    termsAccepted: true,
    ...overrides,
  };
}

function errorsOf(values: CheckoutFormValues, on = schema): Record<string, string[]> {
  const parsed = on.safeParse(values);
  if (parsed.success) return {};
  return checkoutFieldErrors(parsed.error);
}

describe("Kassenformular: Grundfall Privatkunde Italien", () => {
  it("akzeptiert eine vollstaendige Bestellung und normalisiert die Angaben", () => {
    const parsed = schema.parse(form());
    expect(parsed.email).toBe("kundin@example.com");
    expect(parsed.shippingAddress).toEqual({
      name: "Giulia Bianchi",
      company: null,
      line1: "Via Dante 12",
      line2: null,
      postalCode: "20121",
      city: "Milano",
      province: "MI",
      country: "IT",
      phone: null,
    });
    // Ohne abweichende Rechnungsadresse gilt die Lieferadresse.
    expect(parsed.billingAddress).toEqual(parsed.shippingAddress);
    expect(parsed.invoiceRequested).toBe(false);
    expect(parsed.vatNumber).toBeNull();
    expect(parsed.codiceFiscale).toBeNull();
    expect(parsed.customerNote).toBeNull();
  });

  it("verlangt die Zustimmung zu AGB und Widerrufsbelehrung", () => {
    expect(errorsOf(form({ termsAccepted: false }))).toEqual({ termsAccepted: ["termsRequired"] });
  });

  it("meldet fehlende Pflichtfelder am jeweiligen Feld", () => {
    const errors = errorsOf(form({ email: "", shipping: { ...italianAddress, name: " ", line1: "", city: "" }, shippingRateId: "" }));
    expect(errors.email).toEqual(["required"]);
    expect(errors["shipping.name"]).toEqual(["required"]);
    expect(errors["shipping.line1"]).toEqual(["required"]);
    expect(errors["shipping.city"]).toEqual(["required"]);
    expect(errors.shippingRateId).toEqual(["shippingRequired"]);
  });

  it("lehnt ungueltige E-Mail-Adressen, Telefonnummern und Versandarten ab", () => {
    expect(errorsOf(form({ email: "kein-at-zeichen" })).email).toEqual(["email"]);
    expect(errorsOf(form({ shipping: { ...italianAddress, phone: "abc" } }))["shipping.phone"]).toEqual(["phone"]);
    expect(errorsOf(form({ shippingRateId: "nicht-uuid" })).shippingRateId).toEqual(["shippingRequired"]);
  });

  it("begrenzt die Bestellanmerkung", () => {
    expect(errorsOf(form({ customerNote: "x".repeat(1001) })).customerNote).toEqual(["tooLong"]);
    expect(schema.parse(form({ customerNote: "  Bitte beim Nachbarn abgeben " })).customerNote).toBe("Bitte beim Nachbarn abgeben");
  });
});

describe("Kassenformular: laenderspezifische Pflichtfelder", () => {
  it("Italien: Provinzkuerzel ist Pflicht und besteht aus zwei Buchstaben", () => {
    expect(errorsOf(form({ shipping: { ...italianAddress, province: "" } }))["shipping.province"]).toEqual(["provinceIt"]);
    expect(errorsOf(form({ shipping: { ...italianAddress, province: "Milano" } }))["shipping.province"]).toEqual(["provinceIt"]);
    expect(errorsOf(form({ shipping: { ...italianAddress, province: "M1" } }))["shipping.province"]).toEqual(["provinceIt"]);
  });

  it("Italien: CAP hat genau fuenf Ziffern", () => {
    expect(errorsOf(form({ shipping: { ...italianAddress, postalCode: "2012" } }))["shipping.postalCode"]).toEqual(["postalCodeIt"]);
    expect(errorsOf(form({ shipping: { ...italianAddress, postalCode: "2012A" } }))["shipping.postalCode"]).toEqual(["postalCodeIt"]);
  });

  it("andere Laender: Provinz ist freiwillig, die Postleitzahl folgt dem Landesformat", () => {
    expect(errorsOf(form({ shipping: germanAddress }))).toEqual({});
    expect(schema.parse(form({ shipping: germanAddress })).shippingAddress.province).toBeNull();
    expect(errorsOf(form({ shipping: { ...germanAddress, postalCode: "1011" } }))["shipping.postalCode"]).toEqual(["postalCode"]);
    const dutch = { ...germanAddress, country: "NL", postalCode: "1012 AB", city: "Amsterdam" };
    expect(errorsOf(form({ shipping: dutch }))).toEqual({});
    expect(errorsOf(form({ shipping: { ...dutch, postalCode: "1012" } }))["shipping.postalCode"]).toEqual(["postalCode"]);
  });

  it("lehnt Laender ab, in die nicht geliefert wird", () => {
    const spanish = { ...germanAddress, country: "ES", postalCode: "28001", city: "Madrid" };
    expect(errorsOf(form({ shipping: spanish }))["shipping.country"]).toEqual(["countryNotSupported"]);
    expect(errorsOf(form({ shipping: { ...germanAddress, country: "" } }))["shipping.country"]).toEqual(["required"]);
  });

  it("Lieferlaender kommen aus den Einstellungen (Gross-/Kleinschreibung egal)", () => {
    const onlyGermany = createCheckoutSchema({ shipToCountries: ["de"] });
    expect(errorsOf(form({ shipping: germanAddress }), onlyGermany)).toEqual({});
    expect(errorsOf(form(), onlyGermany)["shipping.country"]).toEqual(["countryNotSupported"]);
  });
});

describe("Kassenformular: abweichende Rechnungsadresse", () => {
  it("prueft die Rechnungsadresse nur, wenn sie abweicht", () => {
    expect(errorsOf(form({ billingSameAsShipping: true, billing: { ...EMPTY_ADDRESS } }))).toEqual({});
    const errors = errorsOf(form({ billingSameAsShipping: false, billing: { ...EMPTY_ADDRESS } }));
    expect(errors["billing.name"]).toEqual(["required"]);
    expect(errors["billing.line1"]).toEqual(["required"]);
    expect(errors["billing.country"]).toEqual(["required"]);
  });

  it("wendet die Landesregeln auf das Rechnungsland an, nicht auf das Lieferland", () => {
    const errors = errorsOf(form({ shipping: germanAddress, billingSameAsShipping: false, billing: { ...italianAddress, province: "" } }));
    expect(errors).toEqual({ "billing.province": ["provinceIt"] });
  });

  it("erlaubt eine Rechnungsadresse ausserhalb der Lieferlaender", () => {
    const spanish = { ...germanAddress, country: "ES", postalCode: "28001", city: "Madrid" };
    const parsed = schema.parse(form({ billingSameAsShipping: false, billing: spanish }));
    expect(parsed.billingAddress.country).toBe("ES");
    expect(parsed.shippingAddress.country).toBe("IT");
  });
});

describe("Kassenformular: Unternehmen", () => {
  const company = { ...italianAddress, company: "Bianchi Srl" };

  it("Italien: verlangt Firma, Partita IVA und SdI-Code oder PEC", () => {
    const errors = errorsOf(form({ customerType: "b2b" }));
    expect(errors["shipping.company"]).toEqual(["companyRequired"]);
    expect(errors.vatNumber).toEqual(["vatNumberRequired"]);
    expect(errors.sdiCode).toEqual(["sdiOrPecRequired"]);
  });

  it("Italien: akzeptiert SdI-Code ODER PEC und normalisiert die Angaben", () => {
    const withSdi = schema.parse(form({ customerType: "b2b", shipping: company, vatNumber: "it 012.345.678-90", sdiCode: "abc1234" }));
    expect(withSdi.vatNumber).toBe("IT01234567890");
    expect(withSdi.sdiCode).toBe("ABC1234");
    expect(withSdi.pec).toBeNull();
    // Unternehmen erhalten immer eine Rechnung.
    expect(withSdi.invoiceRequested).toBe(true);

    const withPec = schema.parse(form({ customerType: "b2b", shipping: company, vatNumber: "01234567890", pec: "Fatture@Pec.Example.IT" }));
    expect(withPec.sdiCode).toBeNull();
    expect(withPec.pec).toBe("fatture@pec.example.it");
  });

  it("Italien: prueft die Formate von Partita IVA, SdI-Code, PEC und Codice fiscale", () => {
    const base = { customerType: "b2b" as const, shipping: company };
    expect(errorsOf(form({ ...base, vatNumber: "1234", sdiCode: "ABC1234" })).vatNumber).toEqual(["vatNumberIt"]);
    expect(errorsOf(form({ ...base, vatNumber: "01234567890", sdiCode: "ABC" })).sdiCode).toEqual(["sdiCode"]);
    expect(errorsOf(form({ ...base, vatNumber: "01234567890", pec: "keine-adresse" })).pec).toEqual(["pec"]);
    expect(errorsOf(form({ ...base, vatNumber: "01234567890", sdiCode: "ABC1234", codiceFiscale: "FALSCH" })).codiceFiscale).toEqual(["codiceFiscale"]);
  });

  it("anderes EU-Land: USt-IdNr. ist Pflicht, SdI-Code und PEC nicht", () => {
    const german = { ...germanAddress, company: "Weber GmbH" };
    expect(errorsOf(form({ customerType: "b2b", shipping: german })).vatNumber).toEqual(["vatNumberRequired"]);
    expect(errorsOf(form({ customerType: "b2b", shipping: german })).sdiCode).toBeUndefined();
    expect(errorsOf(form({ customerType: "b2b", shipping: german, vatNumber: "DE 123!" })).vatNumber).toEqual(["vatNumber"]);

    const parsed = schema.parse(form({ customerType: "b2b", shipping: german, vatNumber: "de123456789", sdiCode: "ABC1234", pec: "x@pec.it", codiceFiscale: "RSSMRA85T10A562S" }));
    expect(parsed.vatNumber).toBe("DE123456789");
    // Italienische Angaben werden ausserhalb Italiens nicht weitergegeben.
    expect(parsed.sdiCode).toBeNull();
    expect(parsed.pec).toBeNull();
    expect(parsed.codiceFiscale).toBeNull();
  });

  it("bei abweichender Rechnungsadresse gehoert die Firma zur Rechnungsadresse und das Rechnungsland entscheidet", () => {
    const errors = errorsOf(
      form({ customerType: "b2b", shipping: germanAddress, billingSameAsShipping: false, billing: italianAddress, vatNumber: "01234567890" }),
    );
    expect(errors["billing.company"]).toEqual(["companyRequired"]);
    expect(errors["shipping.company"]).toBeUndefined();
    expect(errors.sdiCode).toEqual(["sdiOrPecRequired"]);
  });
});

describe("Kassenformular: Privatkunde mit Rechnungswunsch", () => {
  it("Italien: verlangt einen gueltigen Codice fiscale", () => {
    expect(errorsOf(form({ invoiceRequested: true })).codiceFiscale).toEqual(["codiceFiscaleRequired"]);
    expect(errorsOf(form({ invoiceRequested: true, codiceFiscale: "12345" })).codiceFiscale).toEqual(["codiceFiscale"]);
    const parsed = schema.parse(form({ invoiceRequested: true, codiceFiscale: "rssmra85t10a562s" }));
    expect(parsed.codiceFiscale).toBe("RSSMRA85T10A562S");
    expect(parsed.invoiceRequested).toBe(true);
  });

  it("ohne Rechnungswunsch wird der Codice fiscale weder verlangt noch weitergegeben", () => {
    const parsed = schema.parse(form({ invoiceRequested: false, codiceFiscale: "unvollstaendig" }));
    expect(parsed.codiceFiscale).toBeNull();
  });

  it("anderes Land: Rechnungswunsch braucht keinen Codice fiscale", () => {
    const parsed = schema.parse(form({ shipping: germanAddress, invoiceRequested: true }));
    expect(parsed.invoiceRequested).toBe(true);
    expect(parsed.codiceFiscale).toBeNull();
  });

  it("gibt bei Privatkunden keine USt-IdNr. weiter", () => {
    expect(schema.parse(form({ vatNumber: "IT01234567890" })).vatNumber).toBeNull();
  });
});

describe("Hilfsfunktionen", () => {
  it("ergaenzt das Laenderpraefix der USt-IdNr. (Griechenland: EL)", () => {
    expect(withVatCountryPrefix("123 456 789", "de")).toBe("DE123456789");
    expect(withVatCountryPrefix("DE123456789", "IT")).toBe("DE123456789");
    expect(withVatCountryPrefix("123456789", "GR")).toBe("EL123456789");
    expect(withVatCountryPrefix("", "DE")).toBe("");
  });

  it("Summenvorschau: normalisiert Laender und verwirft ungueltige Versandarten", () => {
    const parsed = quoteInputSchema.parse({ shipToCountry: " it ", billingCountry: "de", shippingRateId: "kaputt", customerType: "b2b", vatNumber: "de 123.456.789" });
    expect(parsed).toEqual({ shipToCountry: "IT", billingCountry: "DE", shippingRateId: null, customerType: "b2b", vatNumber: "DE123456789" });
    expect(quoteInputSchema.parse({ shipToCountry: "IT", billingCountry: "IT", shippingRateId: RATE_ID, customerType: "b2c" }).shippingRateId).toBe(RATE_ID);
    expect(quoteInputSchema.safeParse({ shipToCountry: "Italien", billingCountry: "IT", customerType: "b2c" }).success).toBe(false);
  });
});
