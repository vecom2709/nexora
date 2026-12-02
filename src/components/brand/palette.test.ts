import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/ui/contrast";
import { BRAND_COLORS, EMAIL_COLORS, EMAIL_COLORS_DARK, LOGO_COLORS, WCAG_AA, contrast, luminance, meetsAA } from "./palette";

const css = readFileSync(path.join(process.cwd(), "src", "app", "globals.css"), "utf8");

function block(name: string): Record<string, string> {
  const match = new RegExp(`/\\* tokens:${name} \\*/([\\s\\S]*?)/\\* /tokens:${name} \\*/`).exec(css);
  if (!match?.[1]) throw new Error(`Token-Block "${name}" fehlt in globals.css`);
  const tokens: Record<string, string> = {};
  for (const declaration of match[1].matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    const [, key, value] = declaration;
    if (key && value) tokens[key] = value.trim().toLowerCase();
  }
  return tokens;
}

const light = block("light");
const dark = block("dark-system");
const lower = (hex: string) => hex.toLowerCase();

describe("Kontrastfunktion", () => {
  it("liefert die bekannten Grenzwerte", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    expect(luminance("#ffffff")).toBeCloseTo(1, 5);
    expect(luminance("#000")).toBe(0);
  });

  it("ist symmetrisch und stimmt mit der bestehenden Pruefung in lib/ui ueberein", () => {
    for (const [a, b] of [
      ["#176B53", "#FFFFFF"],
      ["#102B27", "#F6F5F0"],
      ["#5d6461", "#eceae2"],
    ] as const) {
      expect(contrast(a, b)).toBeCloseTo(contrast(b, a), 10);
      expect(contrast(a, b)).toBeCloseTo(contrastRatio(a, b), 10);
    }
  });

  it("kennt die AA-Schwellen und lehnt ungueltige Farben ab", () => {
    expect(WCAG_AA.text).toBe(4.5);
    expect(meetsAA("#767676", "#ffffff")).toBe(true); // 4.54:1
    expect(meetsAA("#777777", "#ffffff")).toBe(false); // 4.48:1
    expect(meetsAA("#777777", "#ffffff", "large")).toBe(true);
    expect(() => contrast("gruen", "#ffffff")).toThrow();
  });
});

describe("NEXORA-Grundfarben", () => {
  it("sind exakt die vorgegebenen fuenf Farben", () => {
    expect(BRAND_COLORS).toEqual({
      deepEmerald: "#102B27",
      modernGreen: "#176B53",
      warmIvory: "#F6F5F0",
      pureWhite: "#FFFFFF",
      anthracite: "#202323",
    });
  });

  it.each([
    ["Pure White auf Modern Green (Primaerbutton)", BRAND_COLORS.pureWhite, BRAND_COLORS.modernGreen],
    ["Warm Ivory auf Deep Emerald (Markenband)", BRAND_COLORS.warmIvory, BRAND_COLORS.deepEmerald],
    ["Anthracite auf Warm Ivory (Fliesstext)", BRAND_COLORS.anthracite, BRAND_COLORS.warmIvory],
    ["Anthracite auf Pure White (Karten)", BRAND_COLORS.anthracite, BRAND_COLORS.pureWhite],
    ["Modern Green auf Warm Ivory (Links)", BRAND_COLORS.modernGreen, BRAND_COLORS.warmIvory],
    ["Modern Green auf Pure White (Links auf Karten)", BRAND_COLORS.modernGreen, BRAND_COLORS.pureWhite],
  ])("%s erfuellt WCAG AA fuer Text", (_name, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(WCAG_AA.text);
  });
});

describe("Tokens in globals.css sind aus der Palette abgeleitet", () => {
  it("heller Modus: Ivory-Hintergrund, weisse Karten, Anthrazit-Text, Modern Green als Akzent, Deep Emerald als Marke", () => {
    expect(light.bg).toBe(lower(BRAND_COLORS.warmIvory));
    expect(light.surface).toBe(lower(BRAND_COLORS.pureWhite));
    expect(light.fg).toBe(lower(BRAND_COLORS.anthracite));
    expect(light.accent).toBe(lower(BRAND_COLORS.modernGreen));
    expect(light.ring).toBe(lower(BRAND_COLORS.modernGreen));
    expect(light["accent-fg"]).toBe(lower(BRAND_COLORS.pureWhite));
    expect(light.brand).toBe(lower(BRAND_COLORS.deepEmerald));
    expect(light["brand-fg"]).toBe(lower(BRAND_COLORS.warmIvory));
  });

  it("dunkler Modus: Ivory-Schrift auf emerald-getoentem Grund", () => {
    expect(dark.fg).toBe(lower(BRAND_COLORS.warmIvory));
    expect(dark["brand-fg"]).toBe(lower(BRAND_COLORS.warmIvory));
    // Hintergrund dunkler als Karten, Karten dunkler als gedaempfte Flaechen (Tiefenstaffelung).
    expect(luminance(dark.bg as string)).toBeLessThan(luminance(dark.surface as string));
    expect(luminance(dark.surface as string)).toBeLessThan(luminance(dark["surface-muted"] as string));
  });

  it("Logo-Tokens entsprechen LOGO_COLORS", () => {
    expect(light["logo-mark"]).toBe(lower(LOGO_COLORS.light.mark));
    expect(light["logo-mark-fg"]).toBe(lower(LOGO_COLORS.light.markForeground));
    expect(light["logo-accent"]).toBe(lower(LOGO_COLORS.light.accent));
    expect(dark["logo-mark"]).toBe(lower(LOGO_COLORS.dark.mark));
    expect(dark["logo-mark-fg"]).toBe(lower(LOGO_COLORS.dark.markForeground));
    expect(dark["logo-accent"]).toBe(lower(LOGO_COLORS.dark.accent));
  });

  for (const [mode, tokens] of [
    ["hell", light],
    ["dunkel", dark],
  ] as const) {
    it.each([
      ["brand-fg", "brand", WCAG_AA.text],
      ["brand-muted", "brand", WCAG_AA.text],
      ["accent-fg", "accent-hover", WCAG_AA.text],
      ["fg-subtle", "surface-muted", WCAG_AA.text],
      ["success", "bg", WCAG_AA.text],
      ["warning", "bg", WCAG_AA.text],
      ["info", "bg", WCAG_AA.text],
      ["logo-mark-fg", "logo-mark", WCAG_AA.ui],
      ["logo-accent", "logo-mark", WCAG_AA.ui],
    ])(`${mode}: %s auf %s >= %s:1`, (fg, bg, minimum) => {
      const f = tokens[fg];
      const b = tokens[bg];
      expect(f, fg).toBeDefined();
      expect(b, bg).toBeDefined();
      expect(contrast(f as string, b as string), `${f} auf ${b}`).toBeGreaterThanOrEqual(minimum);
    });
  }
});

describe("E-Mail-Farben", () => {
  for (const [mode, colors] of [
    ["hell", EMAIL_COLORS],
    ["dunkel", EMAIL_COLORS_DARK],
  ] as const) {
    it.each([
      ["text", "card"],
      ["muted", "card"],
      ["text", "page"],
      ["muted", "page"],
      ["accentText", "accent"],
      ["brandText", "brand"],
      ["text", "codeBackground"],
      ["accent", "card"],
    ] as const)(`${mode}: %s auf %s erfuellt AA`, (fg, bg) => {
      expect(contrast(colors[fg], colors[bg])).toBeGreaterThanOrEqual(WCAG_AA.text);
    });
  }

  it("verwendet im hellen Entwurf die Grundfarben", () => {
    expect(EMAIL_COLORS.page).toBe(BRAND_COLORS.warmIvory);
    expect(EMAIL_COLORS.card).toBe(BRAND_COLORS.pureWhite);
    expect(EMAIL_COLORS.text).toBe(BRAND_COLORS.anthracite);
    expect(EMAIL_COLORS.accent).toBe(BRAND_COLORS.modernGreen);
    expect(EMAIL_COLORS.brand).toBe(BRAND_COLORS.deepEmerald);
  });
});
