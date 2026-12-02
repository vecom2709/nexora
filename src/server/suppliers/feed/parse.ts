import { parse as parseCsv } from "csv-parse/sync";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import type { FeedMapping } from "@/db/schema";
import { parseDecimalToCents } from "@/lib/money";
import { DomainError } from "@/server/contracts";
import type { CatalogResult, FeedItem, FeedRowResult } from "../adapters/types";

export type FeedFormat = "csv" | "xml";

export type RawRecord = {
  /** CSV: Zeilennummer in der Datei; XML: laufende Nummer des Artikel-Knotens. */
  line: number;
  values: Record<string, string>;
  /** Gesetzt, wenn schon die Zeile selbst nicht lesbar war. */
  error?: string;
};

export type ParsedFeed = { columns: string[]; records: RawRecord[]; itemPath?: string };

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

const DELIMITER_CANDIDATES = [";", ",", "\t"] as const;

/** Erkennt das Trennzeichen anhand der Kopfzeile (Zeichen innerhalb von Anfuehrungszeichen zaehlen nicht). */
export function detectDelimiter(text: string): string {
  const clean = stripBom(text);
  const firstLine = clean.split(/\r\n|\n|\r/).find((l) => l.trim() !== "") ?? "";
  const counts = new Map<string, number>(DELIMITER_CANDIDATES.map((d) => [d, 0]));
  let quoted = false;
  for (const ch of firstLine) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && counts.has(ch)) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let best = ",";
  let bestCount = 0;
  for (const d of DELIMITER_CANDIDATES) {
    const c = counts.get(d) ?? 0;
    if (c > bestCount) {
      best = d;
      bestCount = c;
    }
  }
  return best;
}

/** Erlaubt in der Verwaltung auch die Schreibweisen "\t" und "tab". */
export function normalizeDelimiter(delimiter: string | undefined | null): string | null {
  if (delimiter == null || delimiter === "") return null;
  const d = delimiter.toLowerCase();
  if (d === "\\t" || d === "tab") return "\t";
  return delimiter;
}

function uniqueColumns(header: string[]): string[] {
  const seen = new Map<string, number>();
  return header.map((h, i) => {
    const base = h.trim() === "" ? `column_${i + 1}` : h.trim();
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}_${n}`;
  });
}

type CsvInfoRecord = { record: string[]; info: { lines: number } };

/** Liest CSV mit Kopfzeile. Nicht lesbare Zeilen werden als Fehlerzeilen zurueckgegeben, nicht geworfen. */
export function parseCsvRecords(text: string, delimiter?: string | null): ParsedFeed {
  const clean = stripBom(text);
  const delim = normalizeDelimiter(delimiter) ?? detectDelimiter(clean);
  const broken: RawRecord[] = [];
  let rows: CsvInfoRecord[];
  try {
    rows = parseCsv(clean, {
      delimiter: delim,
      info: true,
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: true,
      trim: true,
      skip_records_with_error: true,
      on_skip: (err) => {
        broken.push({ line: typeof err?.lines === "number" ? err.lines : 0, values: {}, error: err?.message ?? "Zeile nicht lesbar" });
        return undefined;
      },
    }) as unknown as CsvInfoRecord[];
  } catch (e) {
    throw new DomainError("feed_parse_error", `CSV nicht lesbar: ${e instanceof Error ? e.message : String(e)}`);
  }
  const head = rows[0];
  if (!head) throw new DomainError("feed_empty", "Die CSV-Datei enthaelt keine Kopfzeile");
  const columns = uniqueColumns(head.record);
  const records: RawRecord[] = [];
  for (const row of rows.slice(1)) {
    const cells = row.record;
    const line = row.info.lines;
    if (cells.every((c) => c === "")) continue;
    const extra = cells.slice(columns.length);
    if (cells.length < columns.length || extra.some((c) => c !== "")) {
      const values: Record<string, string> = {};
      columns.forEach((c, i) => (values[c] = cells[i] ?? ""));
      records.push({
        line,
        values,
        error: `Spaltenanzahl ${cells.length} passt nicht zur Kopfzeile (${columns.length})`,
      });
      continue;
    }
    const values: Record<string, string> = {};
    columns.forEach((c, i) => (values[c] = cells[i] ?? ""));
    records.push({ line, values });
  }
  records.push(...broken);
  records.sort((a, b) => a.line - b.line);
  return { columns, records };
}

type XmlNode = { [key: string]: XmlValue };
type XmlValue = string | XmlNode | XmlValue[];

function isNode(v: unknown): v is XmlNode {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Sucht die groesste Liste gleichartiger Knoten (Breitensuche) und liefert ihren Pfad. */
function detectItemPath(root: XmlNode): string | null {
  let best: { path: string; count: number } | null = null;
  const queue: { node: XmlNode; path: string[] }[] = [{ node: root, path: [] }];
  let visited = 0;
  while (queue.length > 0 && visited < 5000) {
    const cur = queue.shift();
    if (!cur) break;
    visited++;
    for (const [key, value] of Object.entries(cur.node)) {
      if (key.startsWith("@") || key === "#text") continue;
      const path = [...cur.path, key];
      if (Array.isArray(value)) {
        const objects = value.filter(isNode);
        if (objects.length > 1 && (!best || objects.length > best.count)) best = { path: path.join("."), count: objects.length };
        const first = objects[0];
        if (first) queue.push({ node: first, path });
      } else if (isNode(value)) {
        queue.push({ node: value, path });
      }
    }
  }
  if (best) return best.path;
  return null;
}

function resolveItems(root: XmlNode, itemPath: string): XmlNode[] {
  let current: XmlValue[] = [root];
  for (const segment of itemPath.split(".").map((s) => s.trim()).filter((s) => s !== "")) {
    const next: XmlValue[] = [];
    for (const node of current) {
      if (!isNode(node)) continue;
      const child = node[segment];
      if (child === undefined) continue;
      if (Array.isArray(child)) next.push(...child);
      else next.push(child);
    }
    current = next;
  }
  return current.map((v) => (isNode(v) ? v : { "#text": typeof v === "string" ? v : "" }));
}

function flattenXml(value: XmlValue, prefix: string, out: Record<string, string>): void {
  if (typeof value === "string") {
    if (prefix !== "") out[prefix] = value;
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, i) => {
      if (i === 0) flattenXml(entry, prefix, out);
      else flattenXml(entry, `${prefix}.${i + 1}`, out);
    });
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === "#text") {
      // Textinhalt eines Knotens mit Attributen ist auch unter dem Knotennamen selbst erreichbar.
      if (typeof child === "string" && prefix !== "") out[prefix] = child;
      continue;
    }
    flattenXml(child, prefix === "" ? key : `${prefix}.${key}`, out);
  }
}

/** Liest XML; jeder Knoten unter itemPath wird zu einem flachen Datensatz ("a.b", Attribute als "@name"). */
export function parseXmlRecords(text: string, itemPath?: string | null): ParsedFeed {
  const clean = stripBom(text).trim();
  if (clean === "") throw new DomainError("feed_empty", "Die XML-Datei ist leer");
  const validation = XMLValidator.validate(clean);
  if (validation !== true) {
    throw new DomainError("feed_parse_error", `XML nicht wohlgeformt (Zeile ${validation.err.line}): ${validation.err.msg}`);
  }
  let root: XmlNode;
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@",
      textNodeName: "#text",
      parseTagValue: false,
      parseAttributeValue: false,
      trimValues: true,
      ignoreDeclaration: true,
      ignorePiTags: true,
    });
    root = parser.parse(clean) as XmlNode;
  } catch (e) {
    throw new DomainError("feed_parse_error", `XML nicht lesbar: ${e instanceof Error ? e.message : String(e)}`);
  }
  const path = itemPath && itemPath.trim() !== "" ? itemPath.trim() : detectItemPath(root);
  if (!path) {
    throw new DomainError("feed_item_path_missing", "Artikel-Knoten nicht erkennbar; bitte itemPath in der Feldzuordnung angeben");
  }
  const items = resolveItems(root, path);
  const records: RawRecord[] = items.map((item, i) => {
    const values: Record<string, string> = {};
    flattenXml(item, "", values);
    return { line: i + 1, values };
  });
  const columns: string[] = [];
  const seen = new Set<string>();
  for (const r of records.slice(0, 200)) {
    for (const k of Object.keys(r.values)) {
      if (!seen.has(k)) {
        seen.add(k);
        columns.push(k);
      }
    }
  }
  return { columns, records, itemPath: path };
}

export function parseFeedText(text: string, format: FeedFormat, mapping?: Pick<FeedMapping, "delimiter" | "itemPath"> | null): ParsedFeed {
  return format === "csv" ? parseCsvRecords(text, mapping?.delimiter) : parseXmlRecords(text, mapping?.itemPath);
}

function lookup(values: Record<string, string>, lower: Map<string, string>, column: string | undefined): string | null {
  if (column === undefined || column.trim() === "") return null;
  const direct = values[column];
  const value = direct !== undefined ? direct : lower.get(column.trim().toLowerCase());
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function parseNonNegativeInt(value: string, label: string): number {
  const m = /^(-?)(\d+)(?:[.,]\d+)?$/.exec(value.replace(/\s/g, ""));
  if (!m || m[2] === undefined) throw new Error(`${label} ungueltig: "${value}"`);
  if (m[1] === "-") return 0;
  const n = Number(m[2]);
  if (!Number.isSafeInteger(n) || n > 2_000_000_000) throw new Error(`${label} ungueltig: "${value}"`);
  return n;
}

function parseHttpUrl(value: string): string | null {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Wendet die Feldzuordnung auf einen Rohdatensatz an. Wirft Error mit lesbarer Meldung bei ungueltigen Werten. */
export function mapRecord(values: Record<string, string>, fields: FeedMapping["fields"]): FeedItem {
  const lower = new Map<string, string>();
  for (const [k, v] of Object.entries(values)) {
    const key = k.trim().toLowerCase();
    if (!lower.has(key)) lower.set(key, v);
  }
  const get = (column: string | undefined) => lookup(values, lower, column);

  const supplierSku = get(fields.supplierSku);
  if (!supplierSku) throw new Error("Lieferanten-SKU fehlt");
  if (supplierSku.length > 128) throw new Error("Lieferanten-SKU ist laenger als 128 Zeichen");

  let costCents: number | null = null;
  const costCentsRaw = get(fields.costCents);
  const costDecimalRaw = get(fields.costDecimal);
  if (costCentsRaw !== null) {
    if (!/^\d+$/.test(costCentsRaw)) throw new Error(`Einkaufspreis (Cent) ungueltig: "${costCentsRaw}"`);
    costCents = Number(costCentsRaw);
  } else if (costDecimalRaw !== null) {
    try {
      costCents = parseDecimalToCents(costDecimalRaw);
    } catch {
      throw new Error(`Einkaufspreis ungueltig: "${costDecimalRaw}"`);
    }
  }
  if (costCents !== null && (!Number.isSafeInteger(costCents) || costCents < 0 || costCents > 2_000_000_000)) {
    throw new Error("Einkaufspreis liegt ausserhalb des gueltigen Bereichs");
  }

  const stockRaw = get(fields.stock);
  const weightRaw = get(fields.weightGrams);
  const imageRaw = get(fields.imageUrl);
  return {
    supplierSku,
    name: get(fields.name),
    description: get(fields.description),
    costCents,
    stock: stockRaw === null ? null : parseNonNegativeInt(stockRaw, "Bestand"),
    ean: get(fields.ean),
    imageUrl: imageRaw === null ? null : parseHttpUrl(imageRaw),
    weightGrams: weightRaw === null ? null : parseNonNegativeInt(weightRaw, "Gewicht"),
    brand: get(fields.brand),
    category: get(fields.category),
  };
}

/** Bildet alle Rohdatensaetze auf Artikel ab; ungueltige Zeilen werden als Fehlerzeilen gefuehrt. */
export function mapParsedFeed(parsed: ParsedFeed, mapping: Pick<FeedMapping, "fields">): CatalogResult {
  const rows: FeedRowResult[] = parsed.records.map((rec) => {
    if (rec.error !== undefined) {
      return { ok: false, line: rec.line, raw: rec.values, error: rec.error, supplierSku: null };
    }
    try {
      return { ok: true, line: rec.line, raw: rec.values, item: mapRecord(rec.values, mapping.fields) };
    } catch (e) {
      let sku: string | null = null;
      const direct = rec.values[mapping.fields.supplierSku];
      if (typeof direct === "string" && direct.trim() !== "") sku = direct.trim();
      return { ok: false, line: rec.line, raw: rec.values, error: e instanceof Error ? e.message : String(e), supplierSku: sku };
    }
  });
  return { columns: parsed.columns, rows, itemPath: parsed.itemPath };
}
