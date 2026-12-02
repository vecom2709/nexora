/**
 * Minimales Excel-Arbeitsmappen-Paket (Office Open XML / SpreadsheetML, ISO/IEC 29500) ohne Zusatzbibliothek.
 * Aufbau: [Content_Types].xml, _rels/.rels, xl/workbook.xml, xl/_rels/workbook.xml.rels, xl/styles.xml und je
 * Blatt xl/worksheets/sheetN.xml - verpackt mit der vorhandenen ZIP-Implementierung (./zip.ts, "stored").
 * Texte stehen als Inline-Strings in der Zelle (keine sharedStrings noetig); Zahlen als numerische Zellen.
 * Geldbetraege werden als Dezimaltext aus Integer-Cent erzeugt (nie Fliesskomma-Arithmetik).
 */
import { buildZip, readZip } from "./zip";

export type XlsxCell =
  | string
  | null
  | { kind: "text"; value: string; bold?: boolean }
  /** value ist eine Dezimalzahl als Text, z. B. "1234.50" (Punkt als Trenner). */
  | { kind: "number"; value: string; format?: "money" | "integer" | "percent"; bold?: boolean };

export type XlsxSheet = { name: string; rows: XlsxCell[][]; columnWidths?: number[] };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Cent -> Dezimaltext mit Punkt ("-12.05"), ganzzahlig gerechnet. */
export function centsToNumberText(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  return `${negative ? "-" : ""}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Geldzelle aus Cent. */
export function moneyCell(cents: number, bold = false): XlsxCell {
  return { kind: "number", value: centsToNumberText(cents), format: "money", bold };
}

/** Entfernt in XML 1.0 unzulaessige Zeichen und maskiert die Sonderzeichen. */
export function xmlEscape(value: string): string {
  const clean = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "");
  return clean.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** Spaltenbuchstaben (0 -> A, 25 -> Z, 26 -> AA). */
export function columnName(index: number): string {
  let n = index + 1;
  let name = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** Blattname nach Excel-Regeln: hoechstens 31 Zeichen, ohne : \ / ? * [ ]. */
export function safeSheetName(name: string, index: number): string {
  const clean = name.replace(/[:\\/?*[\]]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31);
  return clean.length > 0 ? clean : `Sheet${index + 1}`;
}

const NUMBER_PATTERN = /^-?\d+(\.\d+)?$/;

/*
 * Stile (cellXfs): 0 Standard, 1 fett, 2 Geld "#,##0.00", 3 Geld fett, 4 Ganzzahl, 5 Ganzzahl fett, 6 Prozent "0.00%", 7 Prozent fett.
 */
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="8">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="1" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="10" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function cellXml(cell: XlsxCell, ref: string): string {
  if (cell === null || cell === "") return "";
  if (typeof cell === "string" || cell.kind === "text") {
    const value = typeof cell === "string" ? cell : cell.value;
    const style = typeof cell !== "string" && cell.bold ? ' s="1"' : "";
    return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
  }
  if (!NUMBER_PATTERN.test(cell.value)) throw new Error(`Ungueltige Zahl fuer Zelle ${ref}: ${cell.value}`);
  const base = cell.format === "integer" ? 4 : cell.format === "percent" ? 6 : 2;
  const style = base + (cell.bold ? 1 : 0);
  return `<c r="${ref}" s="${style}"><v>${cell.value}</v></c>`;
}

function sheetXml(sheet: XlsxSheet): string {
  const cols =
    sheet.columnWidths && sheet.columnWidths.length > 0
      ? `<cols>${sheet.columnWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(4, Math.min(80, w))}" customWidth="1"/>`).join("")}</cols>`
      : "";
  const rows = sheet.rows
    .map((row, r) => {
      const cells = row.map((cell, c) => cellXml(cell, `${columnName(c)}${r + 1}`)).join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${cols}<sheetData>${rows}</sheetData></worksheet>`;
}

/** Erzeugt die .xlsx-Datei. Wirft bei leerer Mappe oder doppelten Blattnamen. */
export function buildXlsx(sheets: XlsxSheet[], now: Date = new Date()): Uint8Array {
  if (sheets.length === 0) throw new Error("Mindestens ein Blatt erforderlich");
  const names = sheets.map((s, i) => safeSheetName(s.name, i));
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) throw new Error("Blattnamen muessen eindeutig sein");

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join("")}</Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
    .map((name, i) => `<sheet name="${xmlEscape(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join("")}</sheets></workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join("")}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

  return buildZip(
    [
      { name: "[Content_Types].xml", data: encoder.encode(contentTypes) },
      { name: "_rels/.rels", data: encoder.encode(rootRels) },
      { name: "xl/workbook.xml", data: encoder.encode(workbook) },
      { name: "xl/_rels/workbook.xml.rels", data: encoder.encode(workbookRels) },
      { name: "xl/styles.xml", data: encoder.encode(STYLES_XML) },
      ...sheets.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: encoder.encode(sheetXml(sheet)) })),
    ],
    now,
  );
}

function xmlUnescape(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export type XlsxReadSheet = { name: string; cells: Record<string, { type: "text" | "number"; value: string }> };

/**
 * Liest eine mit buildXlsx erzeugte Mappe wieder ein (Gegenprobe in Tests): Blattnamen aus workbook.xml,
 * Zellen (Inline-Strings und Zahlen) je Adresse.
 */
export function readXlsx(bytes: Uint8Array): XlsxReadSheet[] {
  const files = new Map(readZip(bytes).map((e) => [e.name, decoder.decode(e.data)]));
  for (const required of ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml"]) {
    if (!files.has(required)) throw new Error(`Teil fehlt: ${required}`);
  }
  const workbook = files.get("xl/workbook.xml") ?? "";
  const sheetNames = [...workbook.matchAll(/<sheet name="([^"]*)" sheetId="(\d+)"/g)].map((m) => ({ name: xmlUnescape(m[1] ?? ""), id: Number(m[2]) }));
  return sheetNames.map(({ name, id }) => {
    const xml = files.get(`xl/worksheets/sheet${id}.xml`);
    if (xml === undefined) throw new Error(`Blatt fehlt: ${name}`);
    const cells: XlsxReadSheet["cells"] = {};
    for (const m of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*)>(.*?)<\/c>/g)) {
      const ref = m[1] ?? "";
      const attrs = m[2] ?? "";
      const body = m[3] ?? "";
      if (attrs.includes('t="inlineStr"')) {
        cells[ref] = { type: "text", value: xmlUnescape(/<t[^>]*>([\s\S]*?)<\/t>/.exec(body)?.[1] ?? "") };
      } else {
        cells[ref] = { type: "number", value: /<v>([^<]*)<\/v>/.exec(body)?.[1] ?? "" };
      }
    }
    return { name, cells };
  });
}
