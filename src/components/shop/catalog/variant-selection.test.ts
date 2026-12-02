import { describe, expect, it } from "vitest";
import {
  buildVariantModel,
  initialSelection,
  isValueSelectable,
  maxQuantityFor,
  resolveVariant,
  selectValue,
  stockState,
  type SelectableVariant,
} from "./variant-selection";

function variant(id: string, options: Record<string, string>, available = true, title = id): SelectableVariant {
  return { id, title, options, available };
}

/** Farbe x Groesse; Rot/L ausverkauft, Blau gibt es nur in L, Gruen ist komplett ausverkauft. */
const shirts = [
  variant("red-m", { Farbe: "Rot", Größe: "M" }),
  variant("red-l", { Farbe: "Rot", Größe: "L" }, false),
  variant("blue-l", { Farbe: "Blau", Größe: "L" }),
  variant("green-m", { Farbe: "Grün", Größe: "M" }, false),
];

describe("buildVariantModel", () => {
  it("bildet Gruppen in der Reihenfolge der Optionen und Werte in der Reihenfolge ihres ersten Auftretens", () => {
    const model = buildVariantModel(shirts);
    expect(model.groups.map((group) => group.name)).toEqual(["Farbe", "Größe"]);
    expect(model.groups[0]?.values.map((entry) => entry.value)).toEqual(["Rot", "Blau", "Grün"]);
    expect(model.groups[1]?.values.map((entry) => entry.value)).toEqual(["M", "L"]);
    expect(model.rows.map((row) => row.values)).toEqual([
      ["Rot", "M"],
      ["Rot", "L"],
      ["Blau", "L"],
      ["Grün", "M"],
    ]);
    expect(model.anyAvailable).toBe(true);
  });

  it("braucht bei einer einzigen Variante keine Auswahl", () => {
    const model = buildVariantModel([variant("only", { Farbe: "Rot" })]);
    expect(model.groups).toEqual([]);
    expect(initialSelection(model)).toEqual([]);
    expect(resolveVariant(model, [])?.id).toBe("only");
  });

  it("liefert fuer ein Produkt ohne Varianten ein leeres Modell", () => {
    const model = buildVariantModel([]);
    expect(model.groups).toEqual([]);
    expect(model.anyAvailable).toBe(false);
    expect(resolveVariant(model, [])).toBeNull();
  });

  it("faellt auf die Auswahl ueber den Titel zurueck, wenn Optionen fehlen", () => {
    const model = buildVariantModel([variant("a", {}, true, "Klein"), variant("b", {}, true, "Gross")]);
    expect(model.groups).toEqual([
      {
        name: null,
        values: [
          { value: "a", label: "Klein" },
          { value: "b", label: "Gross" },
        ],
      },
    ]);
    expect(resolveVariant(model, ["b"])?.id).toBe("b");
  });

  it("faellt auf den Titel zurueck, wenn die Optionsnamen uneinheitlich sind", () => {
    const model = buildVariantModel([variant("a", { Farbe: "Rot" }), variant("b", { Größe: "M" })]);
    expect(model.groups).toHaveLength(1);
    expect(model.groups[0]?.name).toBeNull();
  });

  it("faellt auf den Titel zurueck, wenn zwei Varianten dieselbe Kombination haben", () => {
    const model = buildVariantModel([variant("a", { Farbe: "Rot" }), variant("b", { Farbe: "Rot" })]);
    expect(model.groups[0]?.name).toBeNull();
    expect(resolveVariant(model, ["a"])?.id).toBe("a");
    expect(resolveVariant(model, ["b"])?.id).toBe("b");
  });

  it("ignoriert leere Optionsnamen und leere Werte", () => {
    const model = buildVariantModel([variant("a", { Farbe: "Rot", "": "x", Leer: " " }), variant("b", { Farbe: "Blau", "": "y", Leer: "" })]);
    expect(model.groups.map((group) => group.name)).toEqual(["Farbe"]);
  });
});

describe("initialSelection", () => {
  it("waehlt die erste kaufbare Variante", () => {
    const model = buildVariantModel([variant("a", { Farbe: "Rot" }, false), variant("b", { Farbe: "Blau" })]);
    expect(initialSelection(model)).toEqual(["Blau"]);
  });

  it("waehlt die erste Variante, wenn nichts kaufbar ist", () => {
    const model = buildVariantModel([variant("a", { Farbe: "Rot" }, false), variant("b", { Farbe: "Blau" }, false)]);
    expect(model.anyAvailable).toBe(false);
    expect(initialSelection(model)).toEqual(["Rot"]);
  });

  it("uebernimmt eine bevorzugte Variante nur, wenn sie kaufbar ist", () => {
    const model = buildVariantModel(shirts);
    expect(initialSelection(model, "blue-l")).toEqual(["Blau", "L"]);
    expect(initialSelection(model, "red-l")).toEqual(["Rot", "M"]);
    expect(initialSelection(model, "gibt-es-nicht")).toEqual(["Rot", "M"]);
  });
});

describe("resolveVariant", () => {
  const model = buildVariantModel(shirts);

  it("findet die Variante zur vollstaendigen Auswahl", () => {
    expect(resolveVariant(model, ["Blau", "L"])?.id).toBe("blue-l");
    expect(resolveVariant(model, ["Rot", "L"])?.id).toBe("red-l");
  });

  it("liefert null fuer nicht existierende oder unvollstaendige Kombinationen", () => {
    expect(resolveVariant(model, ["Blau", "M"])).toBeNull();
    expect(resolveVariant(model, ["Blau"])).toBeNull();
    expect(resolveVariant(model, ["Blau", "L", "X"])).toBeNull();
  });
});

describe("isValueSelectable", () => {
  const model = buildVariantModel(shirts);

  it("laesst in der ersten Gruppe jeden Wert zu, fuer den es eine kaufbare Variante gibt", () => {
    const selection = ["Rot", "M"];
    expect(isValueSelectable(model, selection, 0, "Rot")).toBe(true);
    // Blau/M gibt es nicht - Blau bleibt trotzdem waehlbar, weil die Groesse nachgefuehrt wird.
    expect(isValueSelectable(model, selection, 0, "Blau")).toBe(true);
    // Gruen ist in jeder Groesse ausverkauft.
    expect(isValueSelectable(model, selection, 0, "Grün")).toBe(false);
  });

  it("deaktiviert in spaeteren Gruppen Kombinationen, die nicht kaufbar sind", () => {
    expect(isValueSelectable(model, ["Rot", "M"], 1, "M")).toBe(true);
    expect(isValueSelectable(model, ["Rot", "M"], 1, "L")).toBe(false); // ausverkauft
    expect(isValueSelectable(model, ["Blau", "L"], 1, "M")).toBe(false); // existiert nicht
    expect(isValueSelectable(model, ["Blau", "L"], 1, "L")).toBe(true);
  });

  it("lehnt unbekannte Werte und Gruppen ab", () => {
    expect(isValueSelectable(model, ["Rot", "M"], 0, "Gelb")).toBe(false);
    expect(isValueSelectable(model, ["Rot", "M"], 2, "M")).toBe(false);
    expect(isValueSelectable(model, ["Rot", "M"], -1, "M")).toBe(false);
  });

  it("laesst alles zum Ansehen zu, wenn gar nichts kaufbar ist", () => {
    const soldOut = buildVariantModel([variant("a", { Farbe: "Rot" }, false), variant("b", { Farbe: "Blau" }, false)]);
    expect(isValueSelectable(soldOut, ["Rot"], 0, "Blau")).toBe(true);
  });
});

describe("selectValue", () => {
  const model = buildVariantModel(shirts);

  it("fuehrt spaetere Gruppen nach, wenn die bisherige Kombination nicht kaufbar ist", () => {
    expect(selectValue(model, ["Rot", "M"], 0, "Blau")).toEqual(["Blau", "L"]);
    expect(selectValue(model, ["Blau", "L"], 0, "Rot")).toEqual(["Rot", "M"]);
  });

  it("behaelt spaetere Werte, solange die Kombination kaufbar ist", () => {
    const variants = [
      variant("1", { Farbe: "Rot", Größe: "M", Material: "Leinen" }),
      variant("2", { Farbe: "Rot", Größe: "L", Material: "Leinen" }),
      variant("3", { Farbe: "Blau", Größe: "M", Material: "Baumwolle" }),
      variant("4", { Farbe: "Blau", Größe: "L", Material: "Leinen" }),
      variant("5", { Farbe: "Blau", Größe: "L", Material: "Baumwolle" }),
    ];
    const wide = buildVariantModel(variants);
    // Groesse L und Material Leinen bleiben beim Farbwechsel erhalten.
    expect(selectValue(wide, ["Rot", "L", "Leinen"], 0, "Blau")).toEqual(["Blau", "L", "Leinen"]);
    // Blau/M gibt es nur in Baumwolle: Groesse bleibt, Material wird nachgefuehrt.
    expect(selectValue(wide, ["Rot", "M", "Leinen"], 0, "Blau")).toEqual(["Blau", "M", "Baumwolle"]);
    // Aenderung in der Mitte laesst die Gruppen davor unberuehrt.
    expect(selectValue(wide, ["Blau", "M", "Baumwolle"], 1, "L")).toEqual(["Blau", "L", "Baumwolle"]);
  });

  it("aendert nichts bei einem nicht waehlbaren Wert", () => {
    const selection = ["Rot", "M"];
    expect(selectValue(model, selection, 1, "L")).toBe(selection);
    expect(selectValue(model, selection, 0, "Grün")).toBe(selection);
    expect(selectValue(model, selection, 0, "Gelb")).toBe(selection);
  });

  it("erreicht jede kaufbare Variante von jeder Startauswahl aus (keine Sackgassen)", () => {
    const starts = model.rows.map((row) => row.values);
    for (const start of starts) {
      for (const target of model.rows.filter((row) => row.variant.available)) {
        let selection = [...start];
        target.values.forEach((value, groupIndex) => {
          expect(isValueSelectable(model, selection, groupIndex, value)).toBe(true);
          selection = selectValue(model, selection, groupIndex, value);
        });
        expect(resolveVariant(model, selection)?.id).toBe(target.variant.id);
      }
    }
  });

  it("liefert immer eine existierende Kombination", () => {
    for (const group of model.groups.keys()) {
      for (const entry of model.groups[group]?.values ?? []) {
        const next = selectValue(model, ["Rot", "M"], group, entry.value);
        expect(resolveVariant(model, next)).not.toBeNull();
      }
    }
  });
});

describe("maxQuantityFor und stockState", () => {
  it("begrenzt die Menge auf den Bestand, ausser bei Nachbestellung", () => {
    expect(maxQuantityFor({ stock: 3, allowBackorder: false, available: true }, 99)).toBe(3);
    expect(maxQuantityFor({ stock: 500, allowBackorder: false, available: true }, 99)).toBe(99);
    expect(maxQuantityFor({ stock: 0, allowBackorder: true, available: true }, 99)).toBe(99);
    expect(maxQuantityFor({ stock: 3, allowBackorder: true, available: true }, 99)).toBe(99);
    expect(maxQuantityFor({ stock: 7, allowBackorder: false, available: false }, 99)).toBe(0);
  });

  it("leitet den Verfuegbarkeitshinweis aus Bestand und Nachbestellbarkeit ab", () => {
    expect(stockState({ stock: 20, allowBackorder: false, available: true })).toBe("inStock");
    expect(stockState({ stock: 5, allowBackorder: false, available: true })).toBe("low");
    expect(stockState({ stock: 2, allowBackorder: true, available: true })).toBe("inStock");
    expect(stockState({ stock: 0, allowBackorder: true, available: true })).toBe("backorder");
    expect(stockState({ stock: 0, allowBackorder: false, available: false })).toBe("outOfStock");
    expect(stockState({ stock: 9, allowBackorder: false, available: false })).toBe("outOfStock");
  });
});
