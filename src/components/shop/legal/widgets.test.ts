import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { loadNamespaces, type MessageTree } from "@/i18n/namespaces";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { shopSettingsSchema } from "@/server/settings";
import { buildLegalFacts, type LegalShippingRateInput } from "./facts";
import { AddresseeBlock, CompanyBlock, ContactBlock, CookieTable, CountryList, ExtraImprint, RateTable, WithdrawalForm, type LegalText } from "./widgets";

async function translator(locale: Locale): Promise<LegalText> {
  const messages = await loadNamespaces(locale);
  const t = createTranslator({ locale, messages: messages as unknown as Record<string, MessageTree>, namespace: "legal" });
  return t as unknown as LegalText;
}

function html(element: ReactElement): string {
  return renderToStaticMarkup(element);
}

/** Testwerte, keine echte Firma. */
const filled = shopSettingsSchema.parse({
  shop: { name: "Bottega Prova", supportEmail: "aiuto@bottega-prova.test", shipToCountries: ["IT", "DE", "AT"] },
  company: {
    legalName: "Bottega Prova di Test Persona",
    vatNumber: "01234567890",
    codiceFiscale: "TSTPRS80A01H501U",
    reaNumber: "MI-0000000",
    pec: "bottega-prova@pec.test",
    phone: "+39 02 0000000",
    address: { line1: "Via della Prova 1", postalCode: "20121", city: "Milano", province: "MI", country: "IT" },
  },
  legal: { extraImprint: "Zusatz <b>ohne</b> HTML" },
});

const rates: LegalShippingRateInput[] = [
  { id: "a", name: "Standard", countries: ["IT", "DE", "AT"], minWeightGrams: 0, maxWeightGrams: 2000, priceCents: 690, freeAboveCents: 8000, deliveryDaysMin: 2, deliveryDaysMax: 4, active: true },
  { id: "b", name: "Schwer", countries: ["IT"], minWeightGrams: 2001, maxWeightGrams: null, priceCents: 0, freeAboveCents: null, deliveryDaysMin: 3, deliveryDaysMax: 3, active: true },
];

describe("Bausteine der Rechtsseiten", () => {
  it("zeigen ohne hinterlegte Angaben einen Hinweis und keine erfundenen Daten", async () => {
    const text = await translator("de");
    const facts = buildLegalFacts(shopSettingsSchema.parse({ shop: { shipToCountries: [] } }));
    const props = { facts, text, locale: "de" };

    const company = html(createElement(CompanyBlock, props));
    expect(company).toContain("Anbieterangaben noch nicht hinterlegt");
    expect(company).not.toMatch(/Partita IVA|REA|<address/);
    expect(html(createElement(ContactBlock, props))).toBe("");
    expect(html(createElement(AddresseeBlock, props))).toContain("Anbieterangaben noch nicht hinterlegt");
    expect(html(createElement(ExtraImprint, { facts }))).toBe("");
    expect(html(createElement(CountryList, props))).toContain("Derzeit keine Lieferländer");
    expect(html(createElement(RateTable, props))).toContain("Derzeit keine Versandtarife veröffentlicht");

    // Das Formular bleibt benutzbar: der Empfaenger ist dann eine leere Zeile zum Ausfuellen.
    const form = html(createElement(WithdrawalForm, props));
    expect(form).toContain("Widerrufsformular");
    expect(form).not.toContain("<address");
    for (const markup of [company, form]) expect(markup).not.toMatch(/undefined|null|\[object/);
  });

  it("zeigen die hinterlegten Angaben vollstaendig", async () => {
    const text = await translator("de");
    const facts = buildLegalFacts(filled, rates);
    const props = { facts, text, locale: "de" };

    const company = html(createElement(CompanyBlock, props));
    for (const part of ["Bottega Prova di Test Persona", "Via della Prova 1", "20121 Milano (MI)", "Italien", "IT01234567890", "TSTPRS80A01H501U", "MI-0000000"]) {
      expect(company, part).toContain(part);
    }

    const contact = html(createElement(ContactBlock, props));
    expect(contact).toContain('href="mailto:aiuto@bottega-prova.test"');
    expect(contact).toContain('href="mailto:bottega-prova@pec.test"');
    expect(contact).toContain('href="tel:+39020000000"');

    const form = html(createElement(WithdrawalForm, props));
    expect(form).toContain("Bottega Prova di Test Persona");
    expect(form).toContain("aiuto@bottega-prova.test");
    expect(form).toContain("Unzutreffendes streichen");

    // Freitext aus den Einstellungen wird als Text ausgegeben, nicht als HTML.
    expect(html(createElement(ExtraImprint, { facts }))).toContain("Zusatz &lt;b&gt;ohne&lt;/b&gt; HTML");

    const countries = html(createElement(CountryList, props));
    expect(countries.indexOf("Deutschland")).toBeLessThan(countries.indexOf("Italien"));
    expect(countries.indexOf("Italien")).toBeLessThan(countries.indexOf("Österreich"));
  });

  it("geben Versandtarife mit Laendern, Gewicht, Preis und Lieferzeit aus", async () => {
    const text = await translator("de");
    const table = html(createElement(RateTable, { facts: buildLegalFacts(filled, rates), text, locale: "de" }));
    expect(table).toContain("Alle Lieferländer");
    expect(table).toContain("bis 2 kg");
    expect(table).toMatch(/6,90\s€/);
    expect(table).toMatch(/kostenlos ab 80,00\s€ Bestellwert/);
    expect(table).toContain("2–4 Werktage");
    // Zweiter Tarif: nur Italien, ab 2,001 kg, kostenlos, genau 3 Werktage.
    expect(table).toContain("ab 2 kg");
    expect(table).toContain(">kostenlos<");
    expect(table).toContain("3 Werktage");
    expect((table.match(/<tr/g) ?? []).length).toBe(3);
  });

  it("listen die Cookies mit ihren technischen Namen in jeder Sprache", async () => {
    const names = {
      cart: "cart",
      session: "session",
      wishlist: "wishlist",
      locale: "NEXT_LOCALE",
      theme: "theme",
      notice: "cookie-notice-dismissed",
      compare: "nexora.compare",
    };
    for (const locale of SUPPORTED_LOCALES) {
      const table = html(createElement(CookieTable, { text: await translator(locale), names }));
      for (const name of Object.values(names)) expect(table, `${locale}: ${name}`).toContain(`>${name}<`);
      expect((table.match(/<tr/g) ?? []).length, locale).toBe(8);
      expect(table, locale).not.toMatch(/privacy\.cookieTable/);
    }
  });
});
