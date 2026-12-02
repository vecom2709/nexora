import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  exchangeRateFormSchema,
  FIELD_ERROR_KEYS,
  gpsrFormSchema,
  parseRateInput,
  pricingRuleFormSchema,
  supplierTermsFormSchema,
} from "./form-parse";
import { intlFormat } from "./format";

const emptyRule = {
  name: "",
  scope: "global",
  categoryId: "",
  priority: "",
  targetMargin: "",
  minProfit: "",
  minMargin: "",
  maxPrice: "",
  rounding: "none",
  paymentFeeBp: "",
  paymentFeeFixed: "",
  returnRate: "",
  adCost: "",
  otherCost: "",
  autoAdjust: "",
  autoDeactivate: "",
  active: "on",
  notes: "",
};

describe("Formular Preisregel", () => {
  it("leere Kostenfelder bleiben null (nicht gepflegt), nicht 0", () => {
    const parsed = pricingRuleFormSchema.parse(emptyRule);
    expect(parsed).toMatchObject({ paymentFeeBp: null, returnRateBp: null, adCostBp: null, targetMarginBp: null, minProfitCents: null, priority: 0, active: true, autoAdjust: false });
  });

  it("wandelt Prozent in Basispunkte und Euro in Cent; 0 bleibt 0", () => {
    const parsed = pricingRuleFormSchema.parse({ ...emptyRule, targetMargin: "30", paymentFeeBp: "1,5", paymentFeeFixed: "0,25", adCost: "0", minProfit: "3,50" });
    expect(parsed).toMatchObject({ targetMarginBp: 3000, paymentFeeBp: 150, paymentFeeFixedCents: 25, adCostBp: 0, minProfitCents: 350 });
  });

  it("Kategorie-Regel ohne Kategorie und ungueltige Zahlen ergeben Feldfehler mit Schluessel", () => {
    const result = pricingRuleFormSchema.safeParse({ ...emptyRule, scope: "category", targetMargin: "abc" });
    expect(result.success).toBe(false);
    const messages = result.error!.issues.map((i) => `${i.path.join(".")}:${i.message}`);
    expect(messages).toEqual(expect.arrayContaining(["targetMargin:percent"]));
    const scopeOnly = pricingRuleFormSchema.safeParse({ ...emptyRule, scope: "category" });
    expect(scopeOnly.error!.issues.map((i) => `${i.path.join(".")}:${i.message}`)).toEqual(["categoryId:required"]);
  });
});

describe("Kurse, Konditionen, GPSR", () => {
  it("Kurs nur mit Quelle, nie fuer EUR", () => {
    expect(parseRateInput("0,9234")).toBe(923_400);
    expect(parseRateInput("1")).toBe(1_000_000);
    expect(parseRateInput("0")).toBeNull();
    expect(parseRateInput("1,1234567")).toBeNull();
    expect(exchangeRateFormSchema.safeParse({ currency: "usd", rate: "0,92", note: "EZB 01.12." }).data).toEqual({ currency: "USD", rate: 920_000, note: "EZB 01.12." });
    expect(exchangeRateFormSchema.safeParse({ currency: "EUR", rate: "1", note: "abc" }).success).toBe(false);
    expect(exchangeRateFormSchema.safeParse({ currency: "USD", rate: "1", note: "" }).success).toBe(false);
  });

  it("Lieferantenkonditionen: leer = nicht gepflegt", () => {
    const parsed = supplierTermsFormSchema.parse({ supplierId: "00000000-0000-4000-8000-000000000001", currency: "eur", shipping: "", fee: "0" });
    expect(parsed).toEqual({ supplierId: "00000000-0000-4000-8000-000000000001", currency: "EUR", shipping: null, fee: 0 });
  });

  it("GPSR: CE-Auswahl dreiwertig, nur https-Dokumente", () => {
    const base = { manufacturerName: "", manufacturerAddress: "", manufacturerEmail: "", euResponsibleName: "", euResponsibleAddress: "", euResponsibleEmail: "", ceMarking: "", safetyDocUrl: "" };
    expect(gpsrFormSchema.parse(base).ceMarking).toBeNull();
    expect(gpsrFormSchema.parse({ ...base, ceMarking: "yes" }).ceMarking).toBe(true);
    expect(gpsrFormSchema.parse({ ...base, ceMarking: "no" }).ceMarking).toBe(false);
    expect(gpsrFormSchema.safeParse({ ...base, safetyDocUrl: "http://x.example/a.pdf" }).error?.issues[0]?.message).toBe("url");
  });
});

describe("Texte und Formate", () => {
  it("jeder Feldfehler-Schluessel ist in de und it uebersetzt", () => {
    for (const locale of ["de", "it"]) {
      const json = JSON.parse(readFileSync(path.join(process.cwd(), "messages", "admin", locale, "products.json"), "utf8")) as { fieldErrors: Record<string, string> };
      for (const key of FIELD_ERROR_KEYS) expect(json.fieldErrors[key], `${locale}/${key}`).toBeTruthy();
    }
  });

  it("formatiert Betraege, Prozente und Sprachen je Verwaltungssprache", () => {
    const de = intlFormat("de");
    const it_ = intlFormat("it");
    expect(de.money(1250)).toMatch(/12,50/);
    expect(it_.money(null)).toBe("–");
    expect(de.bp(1250)).toMatch(/12,5/);
    expect(de.language("it")).toBe("Italienisch");
    expect(it_.language("de")).toBe("Tedesco");
  });
});
