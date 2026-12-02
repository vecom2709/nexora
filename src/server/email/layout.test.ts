import { describe, expect, it } from "vitest";
import { EMAIL_COLORS, EMAIL_COLORS_DARK } from "@/components/brand/palette";
import { renderHtml, renderText, type Block, type LayoutInfo } from "./layout";

const info: LayoutInfo = { locale: "it", shopName: "OMLIVO", preheader: "Ordine confermato", footerLines: ["OMLIVO S.r.l.", "P. IVA 00000000000"] };

const blocks: Block[] = [
  { kind: "heading", text: "Grazie per il tuo ordine" },
  { kind: "paragraph", text: "Ciao Anna,\nabbiamo ricevuto il tuo ordine." },
  { kind: "button", label: "Vedi ordine", url: "https://example.test/it/account" },
  { kind: "table", header: ["Articolo", "Totale"], rows: [["Lampada <LED>", "19,90 €"]], numeric: [1] },
  { kind: "pairs", rows: [{ label: "Totale", value: "19,90 €", strong: true }] },
  { kind: "pre", text: "stack" },
];

describe("E-Mail-Layout OMLIVO", () => {
  const html = renderHtml(blocks, info);

  it("ist tabellenbasiert mit Inline-Styles und ohne Skripte, Bilder oder externe Ressourcen", () => {
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('<html lang="it">');
    expect(html).toContain('role="presentation"');
    expect(html).not.toMatch(/<script|<img|<link|@import|url\(/i);
    expect(html).toContain('style="margin:0 0 18px;font-size:15px');
  });

  it("verwendet die Markenfarben im hellen Grundentwurf", () => {
    expect(html).toContain(`background:${EMAIL_COLORS.page}`);
    expect(html).toContain(`background:${EMAIL_COLORS.card}`);
    expect(html).toContain(`color:${EMAIL_COLORS.text}`);
    expect(html).toContain(`background:${EMAIL_COLORS.accent}`);
    expect(html).toContain(`background:${EMAIL_COLORS.brand}`);
  });

  it("ist dunkelmodus-tauglich (color-scheme, Medienabfrage, Outlook-Selektor)", () => {
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain("@media (prefers-color-scheme: dark)");
    expect(html).toContain(`.nx-card{background:${EMAIL_COLORS_DARK.card}!important`);
    expect(html).toContain("[data-ogsc] .nx-text");
    // Jede eingefaerbte Flaeche traegt die Klasse, die der Dunkelmodus ueberschreibt.
    expect(html).toMatch(/class="nx-page"/);
    expect(html).toMatch(/class="nx-btn"/);
    expect(html).toMatch(/class="nx-mark"/);
  });

  it("zeigt den Markenkopf mit goldenem Schriftzug und Slogan, ohne gefaelschte Logos oder Siegel", () => {
    expect(html).toContain("letter-spacing:.34em;");
    expect(html).toContain(`color:${EMAIL_COLORS.brandText};">OMLIVO</div>`);
    expect(html).toContain(">INFINITE POSSIBILITIES</div>");
    expect(html).not.toMatch(/siegel|trusted|zertifi|certific/i);
  });

  it("nutzt bei anderem Shopnamen den Namen und dessen Initiale", () => {
    const other = renderHtml(blocks, { ...info, shopName: "Bottega <Rossi>" });
    expect(other).toContain(">B</td>");
    expect(other).toContain("Bottega &lt;Rossi&gt;");
    expect(other).not.toContain(">OMLIVO</div>");
  });

  it("escaped alle Inhalte", () => {
    expect(html).toContain("Lampada &lt;LED&gt;");
    expect(html).not.toContain("<LED>");
    expect(html).toContain("Ciao Anna,<br>abbiamo");
  });

  it("Textfassung bleibt unveraendert schlicht", () => {
    const text = renderText(blocks, info);
    expect(text).toContain("Vedi ordine:\nhttps://example.test/it/account");
    expect(text.endsWith("-- \nOMLIVO S.r.l.\nP. IVA 00000000000\n")).toBe(true);
  });
});
