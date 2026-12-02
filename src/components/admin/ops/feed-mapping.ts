import { z } from "zod";
import type { FeedMapping } from "@/db/schema";

/**
 * Umwandlung zwischen der Feed-Zuordnungsmaske (flache Formularfelder) und FeedMapping.
 * Reine Funktionen ohne Server-Abhaengigkeiten - von der Maske (Client) und den Server Actions genutzt.
 */

export const DELIMITER_OPTIONS = [
  { value: "auto", label: "Automatisch erkennen" },
  { value: "semicolon", label: "Semikolon ( ; )" },
  { value: "comma", label: "Komma ( , )" },
  { value: "tab", label: "Tabulator" },
  { value: "pipe", label: "Senkrechter Strich ( | )" },
] as const;

export type DelimiterChoice = (typeof DELIMITER_OPTIONS)[number]["value"];

const DELIMITER_VALUES: Record<Exclude<DelimiterChoice, "auto">, string> = {
  semicolon: ";",
  comma: ",",
  tab: "tab",
  pipe: "|",
};

/** Zielfelder der Maske in Anzeigereihenfolge. "cost" wird je nach Preisformat zu costDecimal oder costCents. */
export const MAPPING_FIELDS = [
  {
    name: "supplierSku",
    label: "Artikelnummer des Lieferanten",
    required: true,
    hint: "Eindeutige Nummer, über die Artikel wiedererkannt werden.",
    aliases: ["sku", "artikelnummer", "artnr", "artikelnr", "codice", "codicearticolo", "itemnumber", "productcode", "id", "articlenumber", "code"],
  },
  { name: "name", label: "Bezeichnung", required: false, hint: undefined, aliases: ["name", "title", "titel", "bezeichnung", "nome", "descrizionebreve", "productname", "artikelname"] },
  { name: "description", label: "Beschreibung", required: false, hint: undefined, aliases: ["description", "beschreibung", "descrizione", "longdescription", "text"] },
  {
    name: "cost",
    label: "Einkaufspreis (netto)",
    required: false,
    hint: undefined,
    aliases: ["cost", "ek", "einkaufspreis", "prezzo", "prezzoacquisto", "price", "preis", "netprice", "wholesaleprice", "costo"],
  },
  { name: "stock", label: "Bestand", required: false, hint: undefined, aliases: ["stock", "bestand", "qty", "quantity", "menge", "giacenza", "disponibilita", "lagerbestand", "available"] },
  { name: "ean", label: "EAN / GTIN", required: false, hint: undefined, aliases: ["ean", "gtin", "barcode", "ean13", "upc"] },
  { name: "imageUrl", label: "Bild-URL", required: false, hint: undefined, aliases: ["image", "imageurl", "bild", "bildurl", "immagine", "picture", "img", "imagelink"] },
  { name: "weightGrams", label: "Gewicht in Gramm", required: false, hint: undefined, aliases: ["weight", "gewicht", "peso", "weightgrams", "weightg"] },
  { name: "brand", label: "Marke", required: false, hint: undefined, aliases: ["brand", "marke", "marca", "hersteller", "manufacturer"] },
  { name: "category", label: "Kategorie", required: false, hint: undefined, aliases: ["category", "kategorie", "categoria", "warengruppe", "productgroup"] },
] as const;

export type MappingFieldName = (typeof MAPPING_FIELDS)[number]["name"];

/** Werte der Maske (alles Zeichenketten, wie sie im Formular stehen). */
export type MappingFormValues = Record<MappingFieldName, string> & {
  delimiter: DelimiterChoice;
  itemPath: string;
  costFormat: "decimal" | "cents";
  markupPercent: string;
  createMissing: boolean;
};

const columnField = z
  .string()
  .trim()
  .max(200, "Höchstens 200 Zeichen.")
  .optional()
  .transform((value) => (value ? value : undefined));

const PERCENT = /^\d{1,4}(?:[.,]\d{1,2})?$/;

/** "35" | "12,5" | "12.50" -> Basispunkte; leer -> undefined. Ungueltig -> null. */
export function percentToBasisPoints(input: string | undefined | null): number | undefined | null {
  const text = (input ?? "").trim().replace(/\s*%$/, "");
  if (text === "") return undefined;
  if (!PERCENT.test(text)) return null;
  const [whole = "0", fraction = ""] = text.replace(",", ".").split(".");
  const bp = Number.parseInt(whole, 10) * 100 + Number.parseInt(fraction.padEnd(2, "0"), 10);
  return bp <= 100_000 ? bp : null;
}

/** Basispunkte -> Text fuer das Prozentfeld ("3500" -> "35", "1250" -> "12,5"). */
export function basisPointsToPercent(bp: number | undefined | null): string {
  if (bp === undefined || bp === null) return "";
  const whole = Math.trunc(bp / 100);
  const fraction = String(bp % 100).padStart(2, "0").replace(/0+$/, "");
  return fraction === "" ? String(whole) : `${whole},${fraction}`;
}

const mappingFormObject = z.object({
    delimiter: z.enum(["auto", "semicolon", "comma", "tab", "pipe"]).default("auto"),
    itemPath: z
      .string()
      .trim()
      .max(300, "Höchstens 300 Zeichen.")
      .optional()
      .transform((value) => (value ? value : undefined)),
    supplierSku: z.string().trim().min(1, "Bitte die Spalte mit der Artikelnummer wählen.").max(200, "Höchstens 200 Zeichen."),
    name: columnField,
    description: columnField,
    cost: columnField,
    costFormat: z.enum(["decimal", "cents"]).default("decimal"),
    stock: columnField,
    ean: columnField,
    imageUrl: columnField,
    weightGrams: columnField,
    brand: columnField,
    category: columnField,
    markupPercent: z.string().trim().max(10).optional(),
    createMissing: z.boolean().default(false),
});

export const mappingFormSchema = mappingFormObject.superRefine((value, ctx) => {
    if (percentToBasisPoints(value.markupPercent) === null) {
      ctx.addIssue({ code: "custom", path: ["markupPercent"], message: "Aufschlag als Prozentzahl zwischen 0 und 1000 angeben, z. B. 35 oder 12,5." });
    }
    if (value.createMissing && !value.name) {
      ctx.addIssue({ code: "custom", path: ["name"], message: "Zum Anlegen neuer Artikel wird die Spalte mit der Bezeichnung benötigt." });
    }
    if (value.createMissing && !value.cost) {
      ctx.addIssue({ code: "custom", path: ["cost"], message: "Zum Anlegen neuer Artikel wird die Spalte mit dem Einkaufspreis benötigt." });
    }
  });

type Source = FormData | Record<string, string | boolean | undefined | null>;

function read(source: Source, key: string): string | undefined {
  const raw = source instanceof FormData ? source.get(key) : source[key];
  if (typeof raw === "boolean") return raw ? "on" : undefined;
  return typeof raw === "string" ? raw : undefined;
}

/** Rohwerte der Maske aus FormData bzw. einem Objekt einsammeln (ohne Pruefung). */
export function readMappingForm(source: Source): Record<string, unknown> {
  const out: Record<string, unknown> = {
    delimiter: read(source, "delimiter") || undefined,
    itemPath: read(source, "itemPath"),
    costFormat: read(source, "costFormat") || undefined,
    markupPercent: read(source, "markupPercent"),
    createMissing: ["on", "true", "1"].includes(read(source, "createMissing") ?? ""),
  };
  for (const field of MAPPING_FIELDS) out[field.name] = read(source, field.name);
  return out;
}

/**
 * Formulardaten -> FeedMapping. Wirft ZodError; die Pfade entsprechen den Feldnamen der Maske,
 * sodass runAction die Meldungen direkt den Feldern zuordnet.
 * `format` entscheidet, ob Trennzeichen (CSV) oder Artikel-Pfad (XML) uebernommen wird.
 */
export function parseMappingForm(source: Source, format: "csv" | "xml"): FeedMapping {
  const data = mappingFormSchema.parse(readMappingForm(source));
  const fields: FeedMapping["fields"] = { supplierSku: data.supplierSku };
  if (data.name) fields.name = data.name;
  if (data.description) fields.description = data.description;
  if (data.cost) {
    if (data.costFormat === "cents") fields.costCents = data.cost;
    else fields.costDecimal = data.cost;
  }
  if (data.stock) fields.stock = data.stock;
  if (data.ean) fields.ean = data.ean;
  if (data.imageUrl) fields.imageUrl = data.imageUrl;
  if (data.weightGrams) fields.weightGrams = data.weightGrams;
  if (data.brand) fields.brand = data.brand;
  if (data.category) fields.category = data.category;

  const mapping: FeedMapping = { fields, createMissing: data.createMissing };
  if (format === "csv" && data.delimiter !== "auto") mapping.delimiter = DELIMITER_VALUES[data.delimiter];
  if (format === "xml" && data.itemPath) mapping.itemPath = data.itemPath;
  const markupBp = percentToBasisPoints(data.markupPercent);
  if (typeof markupBp === "number") mapping.markupBp = markupBp;
  return mapping;
}

/** Nur Trennzeichen bzw. Artikel-Pfad (fuer "Feed testen", bevor Spalten zugeordnet sind). */
export function parseFeedSourceOptions(source: Source, format: "csv" | "xml"): Pick<FeedMapping, "delimiter" | "itemPath"> {
  const data = mappingFormObject.pick({ delimiter: true, itemPath: true }).parse({
    delimiter: read(source, "delimiter") || undefined,
    itemPath: read(source, "itemPath"),
  });
  const out: Pick<FeedMapping, "delimiter" | "itemPath"> = {};
  if (format === "csv" && data.delimiter !== "auto") out.delimiter = DELIMITER_VALUES[data.delimiter];
  if (format === "xml" && data.itemPath) out.itemPath = data.itemPath;
  return out;
}

function delimiterChoice(delimiter: string | undefined): DelimiterChoice {
  if (!delimiter) return "auto";
  const d = delimiter.toLowerCase();
  if (d === ";") return "semicolon";
  if (d === ",") return "comma";
  if (d === "|") return "pipe";
  if (d === "tab" || d === "\\t" || d === "\t") return "tab";
  return "auto";
}

/** Gespeicherte Zuordnung -> Startwerte der Maske. */
export function mappingToFormValues(mapping: FeedMapping | null | undefined): MappingFormValues {
  const fields = mapping?.fields;
  return {
    delimiter: delimiterChoice(mapping?.delimiter),
    itemPath: mapping?.itemPath ?? "",
    supplierSku: fields?.supplierSku ?? "",
    name: fields?.name ?? "",
    description: fields?.description ?? "",
    cost: fields?.costDecimal ?? fields?.costCents ?? "",
    costFormat: fields?.costCents && !fields.costDecimal ? "cents" : "decimal",
    stock: fields?.stock ?? "",
    ean: fields?.ean ?? "",
    imageUrl: fields?.imageUrl ?? "",
    weightGrams: fields?.weightGrams ?? "",
    brand: fields?.brand ?? "",
    category: fields?.category ?? "",
    markupPercent: basisPointsToPercent(mapping?.markupBp),
    createMissing: mapping?.createMissing === true,
  };
}

function squash(value: string): string {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Vorschlag fuer die Zuordnung aus den erkannten Spaltennamen (bei XML zaehlt der letzte Pfadteil).
 * Jede Spalte wird hoechstens einmal vergeben; exakte Treffer gehen vor.
 */
export function suggestMapping(columns: readonly string[]): Partial<Record<MappingFieldName, string>> {
  const keyed = columns.map((column) => ({ column, key: squash(column.split(/[.>/]/).pop() ?? column) }));
  const used = new Set<string>();
  const out: Partial<Record<MappingFieldName, string>> = {};
  for (const exact of [true, false]) {
    for (const field of MAPPING_FIELDS) {
      if (out[field.name]) continue;
      const aliases: readonly string[] = field.aliases;
      const hit = keyed.find(
        (c) => !used.has(c.column) && c.key !== "" && (exact ? aliases.includes(c.key) : aliases.some((a) => a.length >= 3 && c.key.includes(a))),
      );
      if (hit) {
        out[field.name] = hit.column;
        used.add(hit.column);
      }
    }
  }
  return out;
}
