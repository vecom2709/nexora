import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { descendantIds, flattenCategoryTree, missingLocales, productReadiness, siblingsOf } from "./catalog";
import { addDays, businessDateOf, dashboardRange, startOfBusinessDay, toDateTimeLocalValue, zonedDateTimeToUtc } from "./dates";
import {
  bpToPercentInput,
  centsToInput,
  discountFormSchema,
  formatBp,
  formValues,
  hrefWithParams,
  loginFormSchema,
  moveInList,
  optionsToText,
  parseDateParam,
  parseDiscountForm,
  parseMoneyInput,
  parseOptionsText,
  parsePage,
  parsePercentToBp,
  parseShippingRateForm,
  parseVariantForm,
  productBaseFormSchema,
  productImageFormSchema,
  refundFormSchema,
  stockFormSchema,
  totpFormSchema,
} from "./forms";
import { normalizeSetupStatus } from "./setup-status";
import { coversAllEu, discountState, summarizeCountries } from "./shipping";

function form(entries: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    for (const item of Array.isArray(value) ? value : [value]) data.append(key, item);
  }
  return data;
}

function fieldErrors(run: () => unknown): Record<string, string> {
  try {
    run();
  } catch (error) {
    if (error instanceof ZodError) return Object.fromEntries(error.issues.map((issue) => [issue.path.join("."), issue.message]));
    throw error;
  }
  throw new Error("Erwarteter Validierungsfehler blieb aus.");
}

describe("Geldeingaben", () => {
  it("wandelt Dezimalzahlen in Cent um", () => {
    expect(parseMoneyInput("12,50")).toBe(1250);
    expect(parseMoneyInput("12.50")).toBe(1250);
    expect(parseMoneyInput("12")).toBe(1200);
    expect(parseMoneyInput("0,5")).toBe(50);
    expect(parseMoneyInput("1.234,56")).toBe(123456);
    expect(parseMoneyInput(" 49,90 € ")).toBe(4990);
    expect(parseMoneyInput("0")).toBe(0);
  });

  it("rechnet ohne Gleitkommafehler", () => {
    expect(parseMoneyInput("19,99")).toBe(1999);
    expect(parseMoneyInput("1,15")).toBe(115);
    expect(parseMoneyInput("0,07")).toBe(7);
    expect(parseMoneyInput("4,35")).toBe(435);
    expect(parseMoneyInput("1.005,01")).toBe(100501);
  });

  it("lehnt ungueltige und mehrdeutige Eingaben ab", () => {
    for (const value of ["", "abc", "-5", "12,345", "1.234", "1,2,3", "12,", ",5", "1e3", "12.50.10"]) {
      expect(parseMoneyInput(value), value).toBeNull();
    }
  });

  it("gibt Cent als Eingabewert mit Komma aus", () => {
    expect(centsToInput(1250)).toBe("12,50");
    expect(centsToInput(5)).toBe("0,05");
    expect(centsToInput(0)).toBe("0,00");
    expect(centsToInput(-199)).toBe("-1,99");
    expect(centsToInput(null)).toBe("");
    expect(parseMoneyInput(centsToInput(987654))).toBe(987654);
  });
});

describe("Prozenteingaben", () => {
  it("wandelt Prozent in Basispunkte um", () => {
    expect(parsePercentToBp("10")).toBe(1000);
    expect(parsePercentToBp("12,5")).toBe(1250);
    expect(parsePercentToBp("12.5 %")).toBe(1250);
    expect(parsePercentToBp("0,01")).toBe(1);
    expect(parsePercentToBp("100")).toBe(10000);
    expect(parsePercentToBp("19,99")).toBe(1999);
  });

  it("lehnt Werte ausserhalb von 0 bis 100 und ungueltige Eingaben ab", () => {
    for (const value of ["", "100,01", "101", "-1", "abc", "1,234", "1000"]) {
      expect(parsePercentToBp(value), value).toBeNull();
    }
  });

  it("gibt Basispunkte als Prozent aus", () => {
    expect(bpToPercentInput(1250)).toBe("12,5");
    expect(bpToPercentInput(1000)).toBe("10");
    expect(bpToPercentInput(1)).toBe("0,01");
    expect(bpToPercentInput(2205)).toBe("22,05");
    expect(bpToPercentInput(null)).toBe("");
    expect(formatBp(2200)).toBe("22 %");
    expect(formatBp(-550)).toBe("-5,5 %");
    expect(formatBp(null)).toBe("–");
    expect(parsePercentToBp(bpToPercentInput(1999))).toBe(1999);
  });
});

describe("Rabattformular", () => {
  const base = { code: "sommer10", type: "percent", value: "10", minOrder: "", startsAt: "", endsAt: "", maxUses: "", active: "on" };

  it("Prozentrabatt: Wert in Basispunkten, Code in Grossbuchstaben", () => {
    expect(parseDiscountForm(form(base))).toEqual({
      code: "SOMMER10",
      type: "percent",
      value: 1000,
      minOrderCents: 0,
      startsAt: null,
      endsAt: null,
      maxUses: null,
      active: true,
    });
  });

  it("Festbetrag: Wert in Cent, Mindestbestellwert und Grenzen", () => {
    const parsed = parseDiscountForm(form({ ...base, type: "fixed", value: "5,00", minOrder: "49,90", maxUses: "100", active: "" }));
    expect(parsed.value).toBe(500);
    expect(parsed.minOrderCents).toBe(4990);
    expect(parsed.maxUses).toBe(100);
    expect(parsed.active).toBe(false);
  });

  it("derselbe Zahlenwert bedeutet je Typ etwas anderes", () => {
    expect(parseDiscountForm(form({ ...base, type: "percent", value: "12,5" })).value).toBe(1250);
    expect(parseDiscountForm(form({ ...base, type: "fixed", value: "12,5" })).value).toBe(1250);
    expect(parseDiscountForm(form({ ...base, type: "percent", value: "25" })).value).toBe(2500);
    expect(parseDiscountForm(form({ ...base, type: "fixed", value: "25" })).value).toBe(2500);
    expect(parseDiscountForm(form({ ...base, type: "percent", value: "100" })).value).toBe(10000);
  });

  it("meldet Fehler am Feld", () => {
    expect(fieldErrors(() => parseDiscountForm(form({ ...base, value: "150" })))).toHaveProperty("value");
    expect(fieldErrors(() => parseDiscountForm(form({ ...base, value: "0" })))).toHaveProperty("value");
    expect(fieldErrors(() => parseDiscountForm(form({ ...base, type: "fixed", value: "0" })))).toHaveProperty("value");
    expect(fieldErrors(() => parseDiscountForm(form({ ...base, code: "ab" })))).toHaveProperty("code");
    expect(fieldErrors(() => parseDiscountForm(form({ ...base, code: "mit leer" })))).toHaveProperty("code");
    expect(fieldErrors(() => parseDiscountForm(form({ ...base, type: "gratis" })))).toHaveProperty("type");
    expect(fieldErrors(() => parseDiscountForm(form({ ...base, maxUses: "0" })))).toHaveProperty("maxUses");
    expect(fieldErrors(() => parseDiscountForm(form({ ...base, minOrder: "abc" })))).toHaveProperty("minOrder");
  });

  it("Zeitraum in Ortszeit Italien, Ende nach Beginn", () => {
    const parsed = parseDiscountForm(form({ ...base, startsAt: "2026-07-01T00:00", endsAt: "2026-12-31T23:59" }));
    expect(parsed.startsAt?.toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(parsed.endsAt?.toISOString()).toBe("2026-12-31T22:59:00.000Z");
    expect(fieldErrors(() => parseDiscountForm(form({ ...base, startsAt: "2026-07-02T00:00", endsAt: "2026-07-01T00:00" })))).toHaveProperty("endsAt");
    expect(fieldErrors(() => parseDiscountForm(form({ ...base, startsAt: "morgen" })))).toHaveProperty("startsAt");
  });

  it("das Schema nimmt auch fehlende Kontrollkaestchen ueber formValues entgegen", () => {
    const data = form({ code: "X-1_A", type: "fixed", value: "1" });
    expect(discountFormSchema.parse(formValues(data, ["code", "type", "value", "minOrder", "startsAt", "endsAt", "maxUses", "active"])).active).toBe(false);
  });
});

describe("Versandtarif-Formular", () => {
  const base = {
    name: " Standardversand ",
    countries: ["it", "DE", "de"],
    minWeightGrams: "",
    maxWeightGrams: "",
    price: "5,90",
    freeAbove: "",
    deliveryDaysMin: "3",
    deliveryDaysMax: "5",
    active: "on",
  };

  it("wandelt Preise in Cent und bereinigt Laender", () => {
    expect(parseShippingRateForm(form(base))).toEqual({
      name: "Standardversand",
      countries: ["IT", "DE"],
      minWeightGrams: 0,
      maxWeightGrams: null,
      priceCents: 590,
      freeAboveCents: null,
      deliveryDaysMin: 3,
      deliveryDaysMax: 5,
      active: true,
    });
  });

  it("uebernimmt Gewichtsgrenzen, Freigrenze und Preis 0", () => {
    const parsed = parseShippingRateForm(form({ ...base, minWeightGrams: "1000", maxWeightGrams: "5000", price: "0", freeAbove: "79", active: "" }));
    expect(parsed.minWeightGrams).toBe(1000);
    expect(parsed.maxWeightGrams).toBe(5000);
    expect(parsed.priceCents).toBe(0);
    expect(parsed.freeAboveCents).toBe(7900);
    expect(parsed.active).toBe(false);
  });

  it("meldet Fehler am Feld", () => {
    expect(fieldErrors(() => parseShippingRateForm(form({ ...base, countries: [] })))).toHaveProperty("countries");
    expect(fieldErrors(() => parseShippingRateForm(form({ ...base, countries: ["Italien"] })))).toHaveProperty("countries.0");
    expect(fieldErrors(() => parseShippingRateForm(form({ ...base, price: "" })))).toHaveProperty("price");
    expect(fieldErrors(() => parseShippingRateForm(form({ ...base, price: "5,999" })))).toHaveProperty("price");
    expect(fieldErrors(() => parseShippingRateForm(form({ ...base, minWeightGrams: "500", maxWeightGrams: "100" })))).toHaveProperty("maxWeightGrams");
    expect(fieldErrors(() => parseShippingRateForm(form({ ...base, deliveryDaysMin: "7", deliveryDaysMax: "3" })))).toHaveProperty("deliveryDaysMax");
    expect(fieldErrors(() => parseShippingRateForm(form({ ...base, deliveryDaysMin: "1,5" })))).toHaveProperty("deliveryDaysMin");
    expect(fieldErrors(() => parseShippingRateForm(form({ ...base, name: "" })))).toHaveProperty("name");
  });
});

describe("Variantenformular", () => {
  const base = {
    sku: " TS-BL-M ",
    title: "Blau / M",
    optionsText: "Farbe: Blau\nGröße = M\n",
    price: "49,90",
    compareAt: "59,90",
    cost: "21,35",
    stock: "12",
    allowBackorder: "on",
    supplierSku: "",
    ean: "4006381333931",
    weightGrams: "250",
    active: "on",
  };

  it("wandelt Preise in Cent und Optionen in ein Objekt", () => {
    expect(parseVariantForm(form(base))).toEqual({
      sku: "TS-BL-M",
      title: "Blau / M",
      options: { Farbe: "Blau", Größe: "M" },
      priceCents: 4990,
      compareAtCents: 5990,
      costCents: 2135,
      stock: 12,
      allowBackorder: true,
      supplierSku: null,
      ean: "4006381333931",
      weightGrams: 250,
      active: true,
    });
  });

  it("leere freiwillige Felder: Einkaufspreis 0, kein Streichpreis, Bestand 0", () => {
    const parsed = parseVariantForm(form({ sku: "A", title: "", optionsText: "", price: "10", compareAt: "", cost: "", stock: "", weightGrams: "", ean: "", supplierSku: "" }));
    expect(parsed).toMatchObject({ priceCents: 1000, compareAtCents: null, costCents: 0, stock: 0, weightGrams: 0, options: {}, allowBackorder: false, active: false });
  });

  it("meldet Fehler am Feld", () => {
    expect(fieldErrors(() => parseVariantForm(form({ ...base, compareAt: "49,90" })))).toHaveProperty("compareAt");
    expect(fieldErrors(() => parseVariantForm(form({ ...base, price: "49,9o" })))).toHaveProperty("price");
    expect(fieldErrors(() => parseVariantForm(form({ ...base, price: "" })))).toHaveProperty("price");
    expect(fieldErrors(() => parseVariantForm(form({ ...base, cost: "-1" })))).toHaveProperty("cost");
    expect(fieldErrors(() => parseVariantForm(form({ ...base, ean: "12345" })))).toHaveProperty("ean");
    expect(fieldErrors(() => parseVariantForm(form({ ...base, stock: "1,5" })))).toHaveProperty("stock");
    expect(fieldErrors(() => parseVariantForm(form({ ...base, optionsText: "ohne Trenner" })))).toHaveProperty("optionsText");
    expect(fieldErrors(() => parseVariantForm(form({ ...base, sku: "  " })))).toHaveProperty("sku");
    expect(fieldErrors(() => parseVariantForm(form({ ...base, price: "2.000.000,00" })))).toHaveProperty("price");
  });

  it("Optionen: Hin- und Rueckwandlung, doppelte Namen", () => {
    expect(parseOptionsText(optionsToText({ Farbe: "Rot", Material: "Leinen: grob" }))).toEqual({ options: { Farbe: "Rot", Material: "Leinen: grob" } });
    expect(parseOptionsText("Farbe: Rot\nFarbe: Blau")).toHaveProperty("error");
    expect(parseOptionsText(": Rot")).toHaveProperty("error");
    expect(parseOptionsText("Farbe:")).toHaveProperty("error");
    expect(parseOptionsText("")).toEqual({ options: {} });
  });
});

describe("weitere Formulare", () => {
  it("Erstattung: Betrag in Cent, groesser als 0, mit Grund", () => {
    const id = "0b9f7c0e-5d0f-4d6e-9a53-0c1f2f3a4b5c";
    expect(refundFormSchema.parse({ orderId: id, amount: "12,34", reason: "Ware beschädigt" })).toEqual({ orderId: id, amountCents: 1234, reason: "Ware beschädigt" });
    expect(fieldErrors(() => refundFormSchema.parse({ orderId: id, amount: "0", reason: "Ware beschädigt" }))).toHaveProperty("amount");
    expect(fieldErrors(() => refundFormSchema.parse({ orderId: id, amount: "", reason: "Ware beschädigt" }))).toHaveProperty("amount");
    expect(fieldErrors(() => refundFormSchema.parse({ orderId: id, amount: "5", reason: " x " }))).toHaveProperty("reason");
    expect(fieldErrors(() => refundFormSchema.parse({ orderId: "42", amount: "5", reason: "Kulanz" }))).toHaveProperty("orderId");
  });

  it("Bestandskorrektur: Zugang/Abgang mit Vorzeichen, Inventur ohne", () => {
    const ids = { productId: "0b9f7c0e-5d0f-4d6e-9a53-0c1f2f3a4b5c", variantId: "1b9f7c0e-5d0f-4d6e-9a53-0c1f2f3a4b5c" };
    expect(stockFormSchema.parse({ ...ids, mode: "adjust", amount: "-3" }).amount).toBe(-3);
    expect(stockFormSchema.parse({ ...ids, mode: "adjust", amount: "+10" }).amount).toBe(10);
    expect(stockFormSchema.parse({ ...ids, mode: "set", amount: "0" }).amount).toBe(0);
    expect(fieldErrors(() => stockFormSchema.parse({ ...ids, mode: "adjust", amount: "0" }))).toHaveProperty("amount");
    expect(fieldErrors(() => stockFormSchema.parse({ ...ids, mode: "set", amount: "-1" }))).toHaveProperty("amount");
    expect(fieldErrors(() => stockFormSchema.parse({ ...ids, mode: "adjust", amount: "1,5" }))).toHaveProperty("amount");
  });

  it("Stammdaten: leere Felder werden zu null bzw. bleiben unveraendert", () => {
    const parsed = productBaseFormSchema.parse({ slug: "", brand: " ", categoryId: "", supplierId: "", vatClass: "reduced", hsCode: "6109.10", originCountry: "it", featured: "on" });
    expect(parsed).toEqual({ slug: undefined, brand: null, categoryId: null, supplierId: null, vatClass: "reduced", hsCode: "6109.10", originCountry: "IT", featured: true });
    expect(fieldErrors(() => productBaseFormSchema.parse({ slug: "", brand: "", categoryId: "x", supplierId: "", vatClass: "standard", hsCode: "12", originCountry: "ITA", featured: "" }))).toMatchObject({
      categoryId: expect.any(String),
      hsCode: expect.any(String),
      originCountry: expect.any(String),
    });
  });

  it("Bilder: nur https ohne Zugangsdaten", () => {
    expect(productImageFormSchema.parse({ url: " https://cdn.example.com/a.jpg ", alt: "" })).toEqual({ url: "https://cdn.example.com/a.jpg", alt: null });
    for (const url of ["http://cdn.example.com/a.jpg", "https://user:pw@cdn.example.com/a.jpg", "javascript:alert(1)", "//cdn.example.com/a.jpg", ""]) {
      expect(productImageFormSchema.safeParse({ url, alt: "" }).success, url).toBe(false);
    }
  });

  it("Anmeldung und Bestaetigungscode", () => {
    expect(loginFormSchema.parse({ email: " a@example.com ", password: " geheim " })).toEqual({ email: "a@example.com", password: " geheim " });
    expect(loginFormSchema.safeParse({ email: "kein-at", password: "x" }).success).toBe(false);
    expect(totpFormSchema.parse({ code: "123 456" })).toEqual({ code: "123456" });
    expect(totpFormSchema.safeParse({ code: "12345" }).success).toBe(false);
    expect(totpFormSchema.safeParse({ code: "12345a" }).success).toBe(false);
  });
});

describe("Listen und Adressen", () => {
  it("parsePage, parseDateParam, hrefWithParams", () => {
    expect(parsePage("3")).toBe(3);
    expect(parsePage("0")).toBe(1);
    expect(parsePage("-2")).toBe(1);
    expect(parsePage("abc")).toBe(1);
    expect(parsePage(undefined)).toBe(1);
    expect(parseDateParam("2026-02-28")).toBe("2026-02-28");
    expect(parseDateParam("2026-02-30")).toBe("");
    expect(parseDateParam("28.02.2026")).toBe("");
    expect(hrefWithParams("/admin/orders", { status: "paid", q: "", page: undefined, from: null })).toBe("/admin/orders?status=paid");
    expect(hrefWithParams("/admin/orders", {})).toBe("/admin/orders");
    expect(hrefWithParams("/admin/orders", { q: "a b&c" })).toBe("/admin/orders?q=a+b%26c");
  });

  it("moveInList verschiebt um eine Stelle und erkennt Raender", () => {
    expect(moveInList(["a", "b", "c"], "b", "up")).toEqual(["b", "a", "c"]);
    expect(moveInList(["a", "b", "c"], "b", "down")).toEqual(["a", "c", "b"]);
    expect(moveInList(["a", "b", "c"], "a", "up")).toBeNull();
    expect(moveInList(["a", "b", "c"], "c", "down")).toBeNull();
    expect(moveInList(["a", "b", "c"], "x", "up")).toBeNull();
  });
});

describe("Datumshilfen (Europe/Rome)", () => {
  it("wandelt Ortszeit in UTC, auch ueber die Zeitumstellung", () => {
    expect(zonedDateTimeToUtc("2026-01-15T12:00")?.toISOString()).toBe("2026-01-15T11:00:00.000Z");
    expect(zonedDateTimeToUtc("2026-07-15T12:00")?.toISOString()).toBe("2026-07-15T10:00:00.000Z");
    expect(zonedDateTimeToUtc("2026-03-29T00:00")?.toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(zonedDateTimeToUtc("2026-03-30T00:00")?.toISOString()).toBe("2026-03-29T22:00:00.000Z");
    expect(zonedDateTimeToUtc("2026-02-30T00:00")).toBeNull();
    expect(zonedDateTimeToUtc("2026-01-01T25:00")).toBeNull();
    expect(zonedDateTimeToUtc("gestern")).toBeNull();
  });

  it("Hin- und Rueckwandlung fuer datetime-local", () => {
    const at = new Date("2026-10-25T00:30:00.000Z");
    expect(toDateTimeLocalValue(at)).toBe("2026-10-25T02:30");
    expect(toDateTimeLocalValue(null)).toBe("");
    expect(toDateTimeLocalValue(zonedDateTimeToUtc("2026-08-01T09:15"))).toBe("2026-08-01T09:15");
  });

  it("Geschaeftstag und Zeitraeume der Uebersicht", () => {
    const lateEvening = new Date("2026-06-30T22:30:00.000Z");
    expect(businessDateOf(lateEvening)).toBe("2026-07-01");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(startOfBusinessDay("2026-07-01").toISOString()).toBe("2026-06-30T22:00:00.000Z");

    const today = dashboardRange("today", lateEvening);
    expect(today.from.toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(today.to.toISOString()).toBe("2026-07-01T22:00:00.000Z");
    expect(today.days).toBe(1);

    const week = dashboardRange("7", lateEvening);
    expect(week.from.toISOString()).toBe("2026-06-24T22:00:00.000Z");
    expect(week.days).toBe(7);

    const year = dashboardRange("year", lateEvening);
    expect(year.from.toISOString()).toBe("2025-12-31T23:00:00.000Z");
    expect(year.days).toBe(182);
  });
});

describe("Kategoriebaum", () => {
  const at = (n: number) => new Date(Date.UTC(2026, 0, n));
  const cat = (id: string, parentId: string | null, position: number, day = 1) => ({
    id,
    slug: id,
    parentId,
    position,
    createdAt: at(day),
    translations: [{ locale: "it" as const, name: id.toUpperCase() }],
  });
  const categories = [cat("b", null, 1), cat("a", null, 0), cat("a2", "a", 1), cat("a1", "a", 0), cat("a1x", "a1", 0), cat("waise", "fehlt", 0, 2)];

  it("ordnet nach Position innerhalb der Ebene und rueckt ein", () => {
    expect(flattenCategoryTree(categories).map((node) => `${"-".repeat(node.depth)}${node.category.id}`)).toEqual(["a", "-a1", "--a1x", "-a2", "waise", "b"]);
    expect(siblingsOf(categories, "a").map((c) => c.id)).toEqual(["a1", "a2"]);
  });

  it("kennt Position und Anzahl der Geschwister", () => {
    const nodes = flattenCategoryTree(categories);
    expect(nodes.find((node) => node.category.id === "a2")).toMatchObject({ index: 1, siblingCount: 2, depth: 1 });
    expect(nodes.find((node) => node.category.id === "a")).toMatchObject({ index: 0, siblingCount: 3, depth: 0 });
  });

  it("verliert bei einem Zyklus keine Kategorie", () => {
    const cyclic = [cat("x", "y", 0), cat("y", "x", 0), cat("z", null, 0)];
    expect(flattenCategoryTree(cyclic).map((node) => node.category.id).sort()).toEqual(["x", "y", "z"]);
  });

  it("findet alle Unterkategorien", () => {
    expect([...descendantIds(categories, "a")].sort()).toEqual(["a", "a1", "a1x", "a2"]);
    expect([...descendantIds(categories, "b")]).toEqual(["b"]);
  });
});

describe("Aktivierungsvoraussetzungen", () => {
  const variant = { active: true, priceCents: 1990, costCents: 800, stock: 3, allowBackorder: false, weightGrams: 200 };
  const complete = {
    categoryId: "c",
    supplierId: "s",
    translations: (["it", "de", "en", "fr", "es"] as const).map((locale) => ({ locale, name: "Name", description: "Text" })),
    images: [{}],
    variants: [variant],
  };

  it("vollstaendiges Produkt erfuellt alles", () => {
    expect(productReadiness(complete, "it", "Italienisch").every((item) => item.ok)).toBe(true);
    expect(missingLocales(complete.translations)).toEqual([]);
  });

  it("Pflichtpunkte: Name in der Standardsprache und verkaeufliche Variante", () => {
    const items = productReadiness(
      { ...complete, translations: [{ locale: "de", name: "Nur deutsch", description: "" }], variants: [{ ...variant, priceCents: 0 }, { ...variant, active: false }] },
      "it",
      "Italienisch",
    );
    expect(items.filter((item) => item.required && !item.ok).map((item) => item.key)).toEqual(["default_name", "sellable_variant"]);
    expect(items.filter((item) => item.required).length).toBe(2);
  });

  it("Empfehlungen blockieren das Aktivieren nicht", () => {
    const items = productReadiness({ ...complete, categoryId: null, supplierId: null, images: [], variants: [{ ...variant, costCents: 0, weightGrams: 0, stock: 0 }] }, "it", "Italienisch");
    expect(items.filter((item) => item.required && !item.ok)).toEqual([]);
    expect(items.filter((item) => !item.ok).map((item) => item.key)).toEqual(["image", "category", "supplier", "cost", "weight", "stock"]);
  });
});

describe("Versand- und Rabattanzeige", () => {
  const eu = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"];

  it("fasst Laenderlisten zusammen", () => {
    expect(coversAllEu(eu)).toBe(true);
    expect(coversAllEu(eu.slice(1))).toBe(false);
    expect(summarizeCountries(eu)).toBe("Alle EU-Länder");
    expect(summarizeCountries([...eu, "ch"])).toBe("Alle EU-Länder + CH");
    expect(summarizeCountries(["it", "de"])).toBe("IT, DE");
    expect(summarizeCountries(eu.slice(0, 9))).toBe("AT, BE, BG, HR, CY, CZ + 3 weitere");
  });

  it("bestimmt den Zustand eines Rabattcodes", () => {
    const now = new Date("2026-06-01T12:00:00Z");
    const code = { active: true, startsAt: null, endsAt: null, maxUses: null, usedCount: 0 };
    expect(discountState(code, now)).toBe("active");
    expect(discountState({ ...code, active: false }, now)).toBe("inactive");
    expect(discountState({ ...code, startsAt: new Date("2026-07-01T00:00:00Z") }, now)).toBe("scheduled");
    expect(discountState({ ...code, endsAt: new Date("2026-05-31T00:00:00Z") }, now)).toBe("expired");
    expect(discountState({ ...code, maxUses: 5, usedCount: 5 }, now)).toBe("exhausted");
    expect(discountState({ ...code, maxUses: 5, usedCount: 4 }, now)).toBe("active");
  });
});

describe("Einrichtungsstatus (defensive Auswertung)", () => {
  it("versteht Listen, Objekte mit Liste und Schluessel-Wert-Objekte", () => {
    expect(normalizeSetupStatus([{ key: "stripe", label: "Stripe", done: true, href: "/admin/settings" }])).toEqual([
      { key: "stripe", label: "Stripe", done: true, hint: null, href: "/admin/settings" },
    ]);
    expect(normalizeSetupStatus({ items: [{ id: "smtp", title: "E-Mail", ok: false, message: "SMTP fehlt" }] })).toEqual([
      { key: "smtp", label: "E-Mail", done: false, hint: "SMTP fehlt", href: null },
    ]);
    expect(normalizeSetupStatus({ company: true, shipping: false })).toEqual([
      { key: "company", label: "company", done: true, hint: null, href: null },
      { key: "shipping", label: "shipping", done: false, hint: null, href: null },
    ]);
  });

  it("verlinkt nur interne Verwaltungspfade und ignoriert Unbrauchbares", () => {
    expect(normalizeSetupStatus([{ key: "a", done: false, href: "https://example.com/admin" }])[0]?.href).toBeNull();
    expect(normalizeSetupStatus([{ key: "a", done: false, href: "/administrator" }])[0]?.href).toBeNull();
    expect(normalizeSetupStatus([{ key: "a", status: "done" }])[0]?.done).toBe(true);
    expect(normalizeSetupStatus(null)).toEqual([]);
    expect(normalizeSetupStatus("ok")).toEqual([]);
    expect(normalizeSetupStatus([{ key: "ohne-status" }, 42])).toEqual([]);
  });
});
