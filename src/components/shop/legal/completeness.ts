import type { ShopSettings } from "@/server/settings";

/** Die fuenf Rechtsseiten des Shops (Schluessel = Namensraum-Abschnitt in messages/<locale>/legal.json). */
export const LEGAL_DOC_IDS = ["imprint", "terms", "withdrawal", "privacy", "shippingPayment"] as const;
export type LegalDocId = (typeof LEGAL_DOC_IDS)[number];

/** Ausschnitt der Einstellungen, den die Rechtstexte brauchen (ShopSettings erfuellt ihn). */
export type LegalSettings = {
  shop: Pick<ShopSettings["shop"], "name" | "supportEmail" | "shipToCountries">;
  company: Omit<ShopSettings["company"], "iban">;
  legal: Pick<ShopSettings["legal"], "withdrawalDays">;
};

export type LegalGap = {
  /** Pfad der Einstellung, z. B. "company.address.city". */
  field: string;
  /** Deutsche Bezeichnung fuer die Verwaltung. */
  label: string;
  /** "missing": leer; "invalid": vorhanden, aber formal nicht plausibel. */
  reason: "missing" | "invalid";
  /** Warum die Angabe gebraucht wird (deutsch, fuer die Verwaltung). */
  hint: string;
  /** Rechtsseiten, auf denen die Angabe fehlt. */
  affects: LegalDocId[];
};

const ALL_WITH_IDENTITY: LegalDocId[] = ["imprint", "terms", "withdrawal", "privacy"];

function blank(value: string | undefined | null): boolean {
  return !value || value.trim() === "";
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Pflichtangaben fuer die Rechtstexte, die in den Einstellungen fehlen oder formal nicht stimmen.
 * Leere Liste = alle Pflichtangaben vorhanden. Die Shop-Seiten lassen fehlende Angaben weg (kein Platzhalter);
 * die Verwaltung zeigt diese Liste an, damit vor dem Livegang nichts uebersehen wird.
 *
 * Grundlage: Art. 7 D.Lgs. 70/2003 (Name, Sitz, Kontakt inkl. E-Mail, REA, Partita IVA),
 * Art. 49 Abs. 1 lit. b/c Codice del Consumo (Identitaet, Anschrift, Telefon, E-Mail),
 * Art. 13 DSGVO (Verantwortlicher), Anhang I Teil A/B Richtlinie 2011/83/EU (Adressat des Widerrufs).
 */
export function getLegalCompleteness(settings: LegalSettings): LegalGap[] {
  const gaps: LegalGap[] = [];
  const { company, shop, legal } = settings;

  const missing = (field: string, label: string, hint: string, affects: LegalDocId[]) =>
    gaps.push({ field, label, reason: "missing", hint, affects });
  const invalid = (field: string, label: string, hint: string, affects: LegalDocId[]) =>
    gaps.push({ field, label, reason: "invalid", hint, affects });

  if (blank(company.legalName)) {
    missing(
      "company.legalName",
      "Firma / vollständiger Name des Inhabers",
      "Identität des Anbieters (Art. 7 D.Lgs. 70/2003, Art. 49 Codice del Consumo); Adressat der Widerrufserklärung; Verantwortlicher nach DSGVO.",
      ALL_WITH_IDENTITY,
    );
  }

  const addressHint = "Ladungsfähige Anschrift des Sitzes (Art. 7 D.Lgs. 70/2003); Anschrift für Widerruf und Rücksendung.";
  if (blank(company.address.line1)) missing("company.address.line1", "Straße und Hausnummer", addressHint, ALL_WITH_IDENTITY);
  if (blank(company.address.postalCode)) missing("company.address.postalCode", "Postleitzahl (CAP)", addressHint, ALL_WITH_IDENTITY);
  if (blank(company.address.city)) missing("company.address.city", "Ort", addressHint, ALL_WITH_IDENTITY);
  if (blank(company.address.country)) {
    missing("company.address.country", "Land des Sitzes", addressHint, ALL_WITH_IDENTITY);
  } else if (company.address.country.toUpperCase() === "IT" && blank(company.address.province)) {
    missing("company.address.province", "Provinz (Kürzel, z. B. MI)", "Bei italienischen Anschriften gehört das Provinzkürzel zur vollständigen Adresse.", ALL_WITH_IDENTITY);
  }

  if (blank(company.vatNumber)) {
    missing("company.vatNumber", "Partita IVA", "Pflichtangabe auf der Website (Art. 35 D.P.R. 633/1972, Art. 7 D.Lgs. 70/2003).", ["imprint"]);
  } else if (!/^\d{11}$/.test(company.vatNumber.trim())) {
    invalid("company.vatNumber", "Partita IVA", "Erwartet werden genau 11 Ziffern ohne Länderpräfix.", ["imprint"]);
  }

  if (blank(company.codiceFiscale)) {
    missing("company.codiceFiscale", "Codice Fiscale", "Steuernummer des Unternehmens bzw. Inhabers; bei Einzelunternehmen weicht sie von der Partita IVA ab.", ["imprint"]);
  } else if (!/^(\d{11}|[A-Za-z0-9]{16})$/.test(company.codiceFiscale.trim())) {
    invalid("company.codiceFiscale", "Codice Fiscale", "Erwartet werden 11 Ziffern (Gesellschaft) oder 16 Zeichen (natürliche Person).", ["imprint"]);
  }

  if (blank(company.reaNumber)) {
    missing("company.reaNumber", "REA-Nummer (Registro Imprese)", "Eintragung im Unternehmensregister mit Kammer und Nummer, z. B. „MI-1234567“ (Art. 7 Abs. 1 lit. d D.Lgs. 70/2003).", ["imprint"]);
  }

  if (blank(company.pec)) {
    missing("company.pec", "PEC-Adresse", "Zertifizierte E-Mail-Adresse des Unternehmens (domicilio digitale).", ["imprint"]);
  } else if (!EMAIL_PATTERN.test(company.pec.trim())) {
    invalid("company.pec", "PEC-Adresse", "Keine gültige E-Mail-Adresse.", ["imprint"]);
  }

  // Kontakt-E-Mail: company.email oder ersatzweise shop.supportEmail.
  const emailHint = "E-Mail-Adresse für schnelle, unmittelbare Kontaktaufnahme (Art. 7 D.Lgs. 70/2003); Adresse für Widerruf und Datenschutzanfragen.";
  if (blank(company.email) && blank(shop.supportEmail)) {
    missing("company.email", "E-Mail-Adresse (Unternehmen oder Kundenservice)", emailHint, ALL_WITH_IDENTITY);
  } else {
    if (!blank(company.email) && !EMAIL_PATTERN.test(company.email.trim())) {
      invalid("company.email", "E-Mail-Adresse des Unternehmens", "Keine gültige E-Mail-Adresse.", ALL_WITH_IDENTITY);
    }
    if (!blank(shop.supportEmail) && !EMAIL_PATTERN.test(shop.supportEmail.trim())) {
      invalid("shop.supportEmail", "E-Mail-Adresse des Kundenservice", "Keine gültige E-Mail-Adresse.", ALL_WITH_IDENTITY);
    }
  }

  if (blank(company.phone)) {
    missing("company.phone", "Telefonnummer", "Seit der Omnibus-Richtlinie Pflichtangabe im Fernabsatz (Art. 49 Abs. 1 lit. c Codice del Consumo).", ["imprint", "withdrawal"]);
  }

  if (blank(shop.name) || shop.name.trim() === "Shop") {
    missing("shop.name", "Name des Shops", "Der Standardwert „Shop“ ist noch nicht durch den echten Shopnamen ersetzt; er erscheint in den AGB.", ["terms"]);
  }

  if (shop.shipToCountries.length === 0) {
    missing("shop.shipToCountries", "Lieferländer", "Ohne Lieferländer fehlen die Lieferbeschränkungen (Art. 49 Abs. 1 Codice del Consumo, Art. 8 Abs. 3 Richtlinie 2011/83/EU).", ["shippingPayment", "terms"]);
  }

  if (!Number.isInteger(legal.withdrawalDays) || legal.withdrawalDays < 14) {
    invalid("legal.withdrawalDays", "Widerrufsfrist in Tagen", "Die gesetzliche Mindestfrist beträgt 14 Tage (Art. 52 Codice del Consumo).", ["withdrawal", "terms"]);
  }

  return gaps;
}
