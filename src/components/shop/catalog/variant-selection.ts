/**
 * Variantenauswahl der Produktseite als reine Logik (ohne React, ohne Server-Abhaengigkeiten).
 *
 * Modell: Die Optionen der Varianten ("Farbe": "Rot", "Groesse": "M") werden zu Gruppen in fester Reihenfolge.
 * Die Auswahl ist je Gruppe genau ein Wert. Die Verfuegbarkeit eines Wertes haengt nur von den Gruppen DAVOR ab:
 * Ein Wert ist waehlbar, wenn es mit der Auswahl der vorherigen Gruppen und diesem Wert mindestens eine
 * kaufbare Variante gibt. So ist jede kaufbare Variante von oben nach unten erreichbar (keine Sackgassen),
 * und nicht kaufbare Kombinationen bleiben deaktiviert.
 */

export type SelectableVariant = {
  id: string;
  title: string;
  options: Record<string, string>;
  available: boolean;
};

export type OptionValue = {
  /** Interner Wert (Optionswert bzw. Varianten-ID im Titel-Modus). */
  value: string;
  /** Anzeigetext. */
  label: string;
};

export type OptionGroup = {
  /** Name der Option aus den Produktdaten; null = Auswahl ueber den Variantentitel. */
  name: string | null;
  values: OptionValue[];
};

export type VariantModel<V extends SelectableVariant> = {
  groups: OptionGroup[];
  /** Je Variante die Werte in Reihenfolge der Gruppen. */
  rows: { variant: V; values: string[] }[];
  /** false: nichts ist kaufbar - dann bleibt die Auswahl zum Ansehen frei, der Kauf ist gesperrt. */
  anyAvailable: boolean;
};

/** Auswahl: ein Wert je Gruppe, in Reihenfolge der Gruppen. */
export type Selection = string[];

function optionKeys(variant: SelectableVariant): string[] {
  return Object.keys(variant.options).filter((key) => key.trim() !== "" && (variant.options[key] ?? "").trim() !== "");
}

/**
 * Optionen sind nur dann als Gruppen nutzbar, wenn alle Varianten dieselben Optionsnamen haben
 * und jede Kombination genau eine Variante bezeichnet.
 */
function consistentOptionNames<V extends SelectableVariant>(variants: readonly V[]): string[] | null {
  const first = variants[0];
  if (!first) return null;
  const names = optionKeys(first);
  if (names.length === 0) return null;
  const seen = new Set<string>();
  for (const variant of variants) {
    const own = optionKeys(variant);
    if (own.length !== names.length || !names.every((name) => own.includes(name))) return null;
    const signature = JSON.stringify(names.map((name) => variant.options[name]));
    if (seen.has(signature)) return null;
    seen.add(signature);
  }
  return names;
}

export function buildVariantModel<V extends SelectableVariant>(variants: readonly V[]): VariantModel<V> {
  const anyAvailable = variants.some((variant) => variant.available);
  if (variants.length <= 1) {
    return { groups: [], rows: variants.map((variant) => ({ variant, values: [] })), anyAvailable };
  }

  const names = consistentOptionNames(variants);
  if (!names) {
    // Uneinheitliche oder fehlende Optionen: eine einzige Gruppe, Auswahl ueber den Variantentitel.
    return {
      groups: [{ name: null, values: variants.map((variant) => ({ value: variant.id, label: variant.title })) }],
      rows: variants.map((variant) => ({ variant, values: [variant.id] })),
      anyAvailable,
    };
  }

  const groups: OptionGroup[] = names.map((name) => {
    const values: OptionValue[] = [];
    for (const variant of variants) {
      const value = variant.options[name] ?? "";
      if (!values.some((entry) => entry.value === value)) values.push({ value, label: value });
    }
    return { name, values };
  });
  const rows = variants.map((variant) => ({ variant, values: names.map((name) => variant.options[name] ?? "") }));
  return { groups, rows, anyAvailable };
}

function eligible<V extends SelectableVariant>(model: VariantModel<V>, variant: V): boolean {
  return model.anyAvailable ? variant.available : true;
}

function matchesPrefix(values: readonly string[], selection: readonly string[], length: number): boolean {
  for (let i = 0; i < length; i++) {
    if (values[i] !== selection[i]) return false;
  }
  return true;
}

/** Startauswahl: die erste kaufbare Variante, sonst die erste ueberhaupt. */
export function initialSelection<V extends SelectableVariant>(model: VariantModel<V>, preferredVariantId?: string | null): Selection {
  const preferred = preferredVariantId ? model.rows.find((row) => row.variant.id === preferredVariantId && eligible(model, row.variant)) : undefined;
  const row = preferred ?? model.rows.find((entry) => eligible(model, entry.variant)) ?? model.rows[0];
  return row ? [...row.values] : [];
}

/** Variante zur vollstaendigen Auswahl (oder null, wenn es die Kombination nicht gibt). */
export function resolveVariant<V extends SelectableVariant>(model: VariantModel<V>, selection: Selection): V | null {
  const count = model.groups.length;
  if (selection.length !== count) return null;
  return model.rows.find((row) => matchesPrefix(row.values, selection, count))?.variant ?? null;
}

/**
 * Ist `value` in Gruppe `groupIndex` waehlbar? Massgeblich sind die Auswahl der vorherigen Gruppen und
 * ob damit mindestens eine kaufbare Variante existiert.
 */
export function isValueSelectable<V extends SelectableVariant>(
  model: VariantModel<V>,
  selection: Selection,
  groupIndex: number,
  value: string,
): boolean {
  if (groupIndex < 0 || groupIndex >= model.groups.length) return false;
  return model.rows.some(
    (row) => eligible(model, row.variant) && row.values[groupIndex] === value && matchesPrefix(row.values, selection, groupIndex),
  );
}

/**
 * Neue Auswahl nach Klick auf `value` in Gruppe `groupIndex`. Die Gruppen davor bleiben, die Gruppen danach
 * behalten ihren Wert, solange die Kombination kaufbar ist - sonst springt die Auswahl auf die erste kaufbare
 * Variante mit diesem Anfang. Ein nicht waehlbarer Wert aendert nichts.
 */
export function selectValue<V extends SelectableVariant>(
  model: VariantModel<V>,
  selection: Selection,
  groupIndex: number,
  value: string,
): Selection {
  if (!isValueSelectable(model, selection, groupIndex, value)) return selection;
  const wanted = [...selection.slice(0, groupIndex), value];
  const candidates = model.rows.filter((row) => eligible(model, row.variant) && matchesPrefix(row.values, wanted, groupIndex + 1));

  // Bevorzugt: Kandidat, der moeglichst viele der bisherigen Folgewerte (von links) beibehaelt.
  let best = candidates[0];
  let bestKept = -1;
  for (const candidate of candidates) {
    let kept = 0;
    for (let i = groupIndex + 1; i < model.groups.length; i++) {
      if (candidate.values[i] !== selection[i]) break;
      kept++;
    }
    if (kept > bestKept) {
      best = candidate;
      bestKept = kept;
    }
  }
  return best ? [...best.values] : selection;
}

/** Hoechstmenge im Warenkorb: begrenzt durch den Bestand, ausser die Variante ist nachbestellbar. */
export function maxQuantityFor(variant: { stock: number; allowBackorder: boolean; available: boolean }, cartLimit: number): number {
  if (!variant.available) return 0;
  if (variant.allowBackorder) return cartLimit;
  return Math.max(0, Math.min(variant.stock, cartLimit));
}

export type StockState = "inStock" | "low" | "backorder" | "outOfStock";

/** Ab diesem Bestand wird die verbleibende Stueckzahl genannt. */
export const LOW_STOCK_THRESHOLD = 5;

export function stockState(variant: { stock: number; allowBackorder: boolean; available: boolean }): StockState {
  if (!variant.available) return "outOfStock";
  if (variant.stock <= 0) return "backorder";
  if (variant.stock <= LOW_STOCK_THRESHOLD && !variant.allowBackorder) return "low";
  return "inStock";
}
