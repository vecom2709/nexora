import type { ShopSettings } from "@/server/settings";
import { isEuCountry } from "@/lib/countries";
import type { LegalSettings } from "./completeness";

/**
 * Stand der Textfassung (Datum der letzten inhaltlichen Aenderung der Rechtstexte), ISO-Datum.
 * Bei jeder inhaltlichen Aenderung in messages/<locale>/legal.json anpassen.
 */
export const LEGAL_TEXT_DATE = "2026-11-30";

/**
 * Wer die unmittelbaren Kosten der Ruecksendung nach einem Widerruf traegt.
 * "consumer" ist der gesetzliche Regelfall (Art. 57 Abs. 1 Codice del Consumo), wenn der Verbraucher
 * darueber belehrt wurde. Uebernimmt der Haendler die Kosten, hier auf "seller" stellen.
 * (Eine Einstellung dafuer gibt es im Schema noch nicht - siehe docs/RECHTSTEXTE.md.)
 */
export type ReturnCostPolicy = "consumer" | "seller";
export const RETURN_COST_POLICY: ReturnCostPolicy = "consumer";

/** Einstellungen, die buildLegalFacts liest (ShopSettings erfuellt den Typ). */
export type LegalFactsSettings = LegalSettings & {
  shop: Pick<ShopSettings["shop"], "unpaidOrderTimeoutMinutes">;
  tax: Pick<ShopSettings["tax"], "regime" | "ossRegistered" | "pricesIncludeVat" | "ossThresholdCents">;
  legal: Pick<ShopSettings["legal"], "extraImprint">;
};

/** Versandtarif, wie ihn die Seite braucht (Zeile aus shipping_rates). */
export type LegalShippingRateInput = {
  id: string;
  name: string;
  countries: string[];
  minWeightGrams: number;
  maxWeightGrams: number | null;
  priceCents: number;
  freeAboveCents: number | null;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
  active: boolean;
};

export type LegalShippingRate = {
  id: string;
  name: string;
  /** Lieferlaender dieses Tarifs (nur solche, in die der Shop liefert), ISO-Codes. */
  countries: string[];
  /** true, wenn der Tarif fuer alle Lieferlaender des Shops gilt. */
  allCountries: boolean;
  minWeightGrams: number;
  maxWeightGrams: number | null;
  priceCents: number;
  freeAboveCents: number | null;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
};

export type LegalCompany = {
  legalName: string;
  /** Strasse und Hausnummer. */
  street: string;
  /** "20121 Milano (MI)". */
  cityLine: string;
  /** ISO-Code des Landes; leer, wenn keine Anschrift hinterlegt ist. */
  country: string;
  vatNumber: string;
  codiceFiscale: string;
  reaNumber: string;
  pec: string;
  /** Kontakt-E-Mail fuer Kunden: shop.supportEmail, sonst company.email. */
  email: string;
  phone: string;
};

export type LegalFacts = {
  shopName: string;
  company: LegalCompany;
  /** Name oder Anschrift vorhanden. */
  hasIdentity: boolean;
  /** Strasse und Ort vorhanden - reicht fuer eine Ruecksendeanschrift. */
  hasPostalAddress: boolean;
  /** E-Mail, PEC oder Telefon vorhanden. */
  hasContact: boolean;
  extraImprint: string[];
  withdrawalDays: number;
  returnCosts: ReturnCostPolicy;
  unpaidOrderTimeoutMinutes: number;
  regime: "forfettario" | "ordinario";
  ossRegistered: boolean;
  pricesIncludeVat: boolean;
  ossThresholdCents: number;
  /** Lieferlaender (ISO-Codes, Grossbuchstaben, ohne Dubletten). */
  shipToCountries: string[];
  rates: LegalShippingRate[];
};

function clean(value: string | undefined | null): string {
  return (value ?? "").trim();
}

/** Freitext in Absaetze zerlegen (Leerzeilen trennen Absaetze); leere Absaetze entfallen. */
export function splitParagraphs(text: string): string[] {
  return text
    .split(/\r?\n\s*\r?\n/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** Aktive Tarife auf die Lieferlaender des Shops zuschneiden; Tarife ohne Lieferland entfallen. */
export function publicShippingRates(rates: LegalShippingRateInput[], shipToCountries: string[]): LegalShippingRate[] {
  const allowed = new Set(shipToCountries);
  return rates
    .filter((rate) => rate.active)
    .map((rate) => {
      const countries = [...new Set(rate.countries.map((code) => code.trim().toUpperCase()))].filter((code) => allowed.has(code));
      return {
        id: rate.id,
        name: rate.name,
        countries,
        allCountries: allowed.size > 0 && countries.length === allowed.size,
        minWeightGrams: rate.minWeightGrams,
        maxWeightGrams: rate.maxWeightGrams,
        priceCents: rate.priceCents,
        freeAboveCents: rate.freeAboveCents,
        deliveryDaysMin: rate.deliveryDaysMin,
        deliveryDaysMax: rate.deliveryDaysMax,
      };
    })
    .filter((rate) => rate.countries.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name) || a.minWeightGrams - b.minWeightGrams || a.priceCents - b.priceCents);
}

/** Alles, was die Rechtstexte aus Einstellungen und Datenbank brauchen - ohne erfundene Ersatzwerte. */
export function buildLegalFacts(settings: LegalFactsSettings, rates: LegalShippingRateInput[] = []): LegalFacts {
  const { company, shop, tax, legal } = settings;
  const street = clean(company.address.line1);
  const postalCode = clean(company.address.postalCode);
  const city = clean(company.address.city);
  const province = clean(company.address.province);
  const cityLine = [postalCode, city, province ? `(${province.toUpperCase()})` : ""].filter(Boolean).join(" ");
  const hasAnyAddress = Boolean(street || postalCode || city);

  const shipToCountries = [...new Set(shop.shipToCountries.map((code) => code.trim().toUpperCase()))].filter(isEuCountry);

  const legalCompany: LegalCompany = {
    legalName: clean(company.legalName),
    street,
    cityLine: city || postalCode ? cityLine : "",
    country: hasAnyAddress ? clean(company.address.country).toUpperCase() : "",
    vatNumber: clean(company.vatNumber),
    codiceFiscale: clean(company.codiceFiscale),
    reaNumber: clean(company.reaNumber),
    pec: clean(company.pec),
    email: clean(shop.supportEmail) || clean(company.email),
    phone: clean(company.phone),
  };

  return {
    shopName: clean(shop.name),
    company: legalCompany,
    hasIdentity: Boolean(legalCompany.legalName || hasAnyAddress),
    hasPostalAddress: Boolean(street && city),
    hasContact: Boolean(legalCompany.email || legalCompany.pec || legalCompany.phone),
    extraImprint: splitParagraphs(legal.extraImprint),
    withdrawalDays: legal.withdrawalDays,
    returnCosts: RETURN_COST_POLICY,
    unpaidOrderTimeoutMinutes: shop.unpaidOrderTimeoutMinutes,
    regime: tax.regime,
    ossRegistered: tax.ossRegistered,
    pricesIncludeVat: tax.pricesIncludeVat,
    ossThresholdCents: tax.ossThresholdCents,
    shipToCountries,
    rates: publicShippingRates(rates, shipToCountries),
  };
}
