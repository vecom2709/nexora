import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";

/** Liest die Farbtokens direkt aus globals.css - geprueft wird, was ausgeliefert wird. */
const css = readFileSync(path.join(process.cwd(), "src", "app", "globals.css"), "utf8");

function block(name: string): Record<string, string> {
  const match = new RegExp(`/\\* tokens:${name} \\*/([\\s\\S]*?)/\\* /tokens:${name} \\*/`).exec(css);
  if (!match?.[1]) throw new Error(`Token-Block "${name}" fehlt in globals.css`);
  const tokens: Record<string, string> = {};
  for (const declaration of match[1].matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    const [, key, value] = declaration;
    if (key && value) tokens[key] = value.trim();
  }
  return tokens;
}

const dark = block("dark");
const light = block("light");
const lightSystem = block("light-system");

/** [Vordergrund, Hintergrund, Mindestkontrast] */
const TEXT = 4.5;
const UI = 3;
const pairs: [string, string, number][] = [
  // Fliesstext und abgestufte Texte auf allen Flaechen
  ["fg", "bg", TEXT],
  ["fg", "surface", TEXT],
  ["fg", "surface-muted", TEXT],
  ["fg-muted", "bg", TEXT],
  ["fg-muted", "surface", TEXT],
  ["fg-muted", "surface-muted", TEXT],
  ["fg-subtle", "bg", TEXT],
  ["fg-subtle", "surface", TEXT],
  ["fg-subtle", "surface-muted", TEXT],
  // Akzent als Text/Link und als Buttonflaeche
  ["accent", "bg", TEXT],
  ["accent", "surface", TEXT],
  ["accent", "surface-muted", TEXT],
  ["accent", "accent-soft", TEXT],
  ["accent-fg", "accent", TEXT],
  ["accent-fg", "accent-hover", TEXT],
  // Sekundaerbutton: Flaeche in Textfarbe, Schrift in Hintergrundfarbe
  ["bg", "fg", TEXT],
  // Statusfarben als Text auf ihrer weichen Flaeche und auf Karten
  ["success", "success-soft", TEXT],
  ["success", "surface", TEXT],
  ["warning", "warning-soft", TEXT],
  ["warning", "surface", TEXT],
  ["danger", "danger-soft", TEXT],
  ["danger", "surface", TEXT],
  ["danger", "bg", TEXT],
  ["info", "info-soft", TEXT],
  ["info", "surface", TEXT],
  ["danger-fg", "danger", TEXT],
  ["danger-fg", "danger-hover", TEXT],
  // Bedienelemente: Feldrahmen und Fokusring (WCAG 1.4.11)
  ["border-strong", "surface", UI],
  ["border-strong", "bg", UI],
  ["ring", "bg", UI],
  ["ring", "surface", UI],
];

describe("Farbtokens", () => {
  it("definiert in allen drei Bloecken dieselben Tokens", () => {
    expect(Object.keys(light).sort()).toEqual(Object.keys(dark).sort());
    expect(Object.keys(lightSystem).sort()).toEqual(Object.keys(dark).sort());
  });

  it("haelt beide Hell-Bloecke (Umschalter und System) identisch", () => {
    expect(lightSystem).toEqual(light);
  });

  it("setzt das passende color-scheme; Standard ist dunkel", () => {
    expect(css).toMatch(/tokens:dark \*\/\s*:root \{\s*color-scheme: dark;/);
    expect(css).toMatch(/:root\[data-theme="light"\] \{\s*color-scheme: light;/);
    expect(css).toMatch(/:root\[data-theme="system"\] \{\s*color-scheme: light;/);
  });

  for (const [themeName, tokens] of [
    ["hell", light],
    ["dunkel", dark],
  ] as const) {
    describe(`WCAG-AA-Kontraste (${themeName})`, () => {
      it.each(pairs)("%s auf %s >= %s:1", (foreground, background, minimum) => {
        const fg = tokens[foreground];
        const bg = tokens[background];
        expect(fg, `Token --${foreground}`).toBeDefined();
        expect(bg, `Token --${background}`).toBeDefined();
        const ratio = contrastRatio(fg as string, bg as string);
        expect(ratio, `${fg} auf ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(minimum);
      });
    });
  }

  it("beachtet prefers-reduced-motion und zeigt den Fokus sichtbar", () => {
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toMatch(/:focus-visible \{\s*outline: 2px solid var\(--ring\);/);
  });
});
