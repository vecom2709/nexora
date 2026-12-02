import { describe, expect, it } from "vitest";
import { buildXlsx, centsToNumberText, columnName, moneyCell, readXlsx, safeSheetName, xmlEscape } from "./xlsx";
import { readZip } from "./zip";

describe("xlsx", () => {
  it("Hilfsfunktionen", () => {
    expect(columnName(0)).toBe("A");
    expect(columnName(25)).toBe("Z");
    expect(columnName(26)).toBe("AA");
    expect(columnName(701)).toBe("ZZ");
    expect(columnName(702)).toBe("AAA");
    expect(centsToNumberText(0)).toBe("0.00");
    expect(centsToNumberText(-5)).toBe("-0.05");
    expect(centsToNumberText(123456)).toBe("1234.56");
    expect(xmlEscape(`a<b>&"c'\u0001`)).toBe("a&lt;b&gt;&amp;&quot;c&apos;");
    expect(safeSheetName("Finanzen: 2026/01 [Test]", 0)).toBe("Finanzen  2026 01  Test");
    expect(safeSheetName("x".repeat(40), 0)).toHaveLength(31);
    expect(safeSheetName("''", 2)).toBe("Sheet3");
  });

  it("erzeugt ein gueltiges Paket und liest Text, Zahlen und Sonderzeichen wieder ein", () => {
    const bytes = buildXlsx(
      [
        {
          name: "Übersicht",
          rows: [
            [{ kind: "text", value: "Kennzahl", bold: true }, { kind: "text", value: "Betrag €", bold: true }],
            ["Umsatz <netto> & Co", moneyCell(1234567)],
            ["Erstattungen", moneyCell(-1999, true)],
            [null, { kind: "number", value: "42", format: "integer" }],
          ],
          columnWidths: [30, 14],
        },
        { name: "Zweites Blatt", rows: [["=SUMME(A1)"]] },
      ],
      new Date(Date.UTC(2026, 0, 1)),
    );
    const parts = readZip(bytes).map((e) => e.name);
    expect(parts).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]);
    const sheets = readXlsx(bytes);
    expect(sheets.map((s) => s.name)).toEqual(["Übersicht", "Zweites Blatt"]);
    const cells = sheets[0]?.cells ?? {};
    expect(cells.A1).toEqual({ type: "text", value: "Kennzahl" });
    expect(cells.B1).toEqual({ type: "text", value: "Betrag €" });
    expect(cells.A2).toEqual({ type: "text", value: "Umsatz <netto> & Co" });
    expect(cells.B2).toEqual({ type: "number", value: "12345.67" });
    expect(cells.B3).toEqual({ type: "number", value: "-19.99" });
    expect(cells.A4).toBeUndefined();
    expect(cells.B4).toEqual({ type: "number", value: "42" });
    // Formeltext bleibt Text (Inline-String), wird also nicht ausgefuehrt.
    expect(sheets[1]?.cells.A1).toEqual({ type: "text", value: "=SUMME(A1)" });
  });

  it("lehnt leere Mappen, doppelte Blattnamen und ungueltige Zahlen ab", () => {
    expect(() => buildXlsx([])).toThrow();
    expect(() => buildXlsx([{ name: "A", rows: [] }, { name: "a", rows: [] }])).toThrow();
    expect(() => buildXlsx([{ name: "A", rows: [[{ kind: "number", value: "1e5" }]] }])).toThrow();
  });
});
