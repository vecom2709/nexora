import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PairBarChart, SplitBar } from "./charts";
import { centsToInput, dateOnly, money, pageParam, percentBp } from "./format";

describe("Formate", () => {
  it("zeigt Unbekanntes als Text statt 0", () => {
    expect(money(null, "de", "unbekannt")).toBe("unbekannt");
    expect(money(123456, "de", "unbekannt")).toMatch(/1.?234,56/);
    expect(money(123456, "it", "sconosciuto")).toMatch(/1.?234,56/);
    expect(percentBp(null, "it", "sconosciuto")).toBe("sconosciuto");
    expect(percentBp(1250, "de", "?")).toMatch(/12,5/);
  });

  it("Kalendertage ohne Zeitzonenverschiebung, Eingabewerte, Seitenzahlen", () => {
    expect(dateOnly("2026-12-02", "de")).toBe("02.12.2026");
    expect(dateOnly("2026-12-02", "it")).toBe("02/12/2026");
    expect(centsToInput(0)).toBe("");
    expect(centsToInput(150005)).toBe("1500,05");
    expect(pageParam("3")).toBe(3);
    expect(pageParam("-1")).toBe(1);
    expect(pageParam(["x"])).toBe(1);
  });
});

describe("Diagramme", () => {
  it("PairBarChart: SVG mit Beschriftung, negative Werte und Datentabelle", () => {
    const html = renderToStaticMarkup(
      <PairBarChart
        title="Umsatz und DB"
        data={[
          { label: "01.12", a: 10_000, b: 2_500 },
          { label: "02.12", a: 5_000, b: -700 },
        ]}
        seriesA="Umsatz"
        seriesB="DB"
        formatValue={(v) => `${v / 100} EUR`}
        labelHeader="Tag"
        tableLabel="Tabelle"
        emptyLabel="leer"
      />,
    );
    expect(html).toContain('role="img"');
    expect(html).toContain("fill-danger");
    expect(html).toContain("<details");
    expect(html).toContain("-7 EUR");
  });

  it("PairBarChart ohne Daten zeigt den Leerzustand", () => {
    const html = renderToStaticMarkup(
      <PairBarChart title="T" data={[{ label: "a", a: 0, b: 0 }]} seriesA="A" seriesB="B" formatValue={String} labelHeader="L" tableLabel="X" emptyLabel="Noch nichts" />,
    );
    expect(html).toContain("Noch nichts");
    expect(html).not.toContain("<svg");
  });

  it("SplitBar ignoriert Null- und Negativanteile", () => {
    expect(renderToStaticMarkup(<SplitBar label="R" items={[{ label: "a", value: 0, className: "x" }]} />)).toBe("");
    const html = renderToStaticMarkup(
      <SplitBar
        label="R"
        items={[
          { label: "a", value: 300, className: "x" },
          { label: "b", value: 100, className: "y" },
          { label: "c", value: -5, className: "z" },
        ]}
      />,
    );
    expect(html).toContain("width:75%");
    expect(html).not.toContain('class="h-full z"');
  });
});
