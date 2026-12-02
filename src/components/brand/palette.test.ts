import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/ui/contrast";
import {
  BRAND_COLORS,
  EMAIL_COLORS,
  EMAIL_COLORS_DARK,
  LOGO_COLORS,
  WCAG_AA,
  contrast,
  luminance,
  meetsAA,
} from "./palette";

const css = readFileSync(
  path.join(process.cwd(), "src", "app", "globals.css"),
  "utf8",
);

function block(name: string): Record<string, string> {
  const match = new RegExp(
    `/\\* tokens:${name} \\*/([\\s\\S]*?)/\\* /tokens:${name} \\*/`,
  ).exec(css);
  if (!match?.[1])
    throw new Error(`Token-Block "${name}" fehlt in globals.css`);
  const tokens: Record<string, string> = {};
  for (const declaration of match[1].matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    const [, key, value] = declaration;
    if (key && value) tokens[key] = value.trim().toLowerCase();
  }
  return tokens;
}

const light = block("light");
const dark = block("dark");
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
      ["#D4AF37", "#141414"],
      ["#101010", "#F5F2EB"],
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

describe("OMLIVO-Grundfarben", () => {
  it("sind exakt die verbindlich vorgegebenen acht Farben", () => {
    expect(BRAND_COLORS).toEqual({
      luxuryBlack: "#141414",
      softAnthracite: "#202020",
      deepBlack: "#101010",
      signatureGold: "#D4AF37",
      goldHighlight: "#F5D778",
      warmIvory: "#F5F2EB",
      silverGrey: "#A6A6A6",
      subtleBorder: "#343434",
    });
  });

  it.each([
    [
      "Warm Ivory auf Luxury Black (Haupttext)",
      BRAND_COLORS.warmIvory,
      BRAND_COLORS.luxuryBlack,
    ],
    [
      "Warm Ivory auf Soft Anthracite (Produktkarten)",
      BRAND_COLORS.warmIvory,
      BRAND_COLORS.softAnthracite,
    ],
    [
      "Silver Grey auf Soft Anthracite (Nebeninfo)",
      BRAND_COLORS.silverGrey,
      BRAND_COLORS.softAnthracite,
    ],
    [
      "Silver Grey auf Deep Black (Navigation)",
      BRAND_COLORS.silverGrey,
      BRAND_COLORS.deepBlack,
    ],
    [
      "Signature Gold auf Luxury Black (Links)",
      BRAND_COLORS.signatureGold,
      BRAND_COLORS.luxuryBlack,
    ],
    [
      "Luxury Black auf Signature Gold (goldener Button)",
      BRAND_COLORS.luxuryBlack,
      BRAND_COLORS.signatureGold,
    ],
    [
      "Luxury Black auf Gold Highlight (Button-Hover)",
      BRAND_COLORS.luxuryBlack,
      BRAND_COLORS.goldHighlight,
    ],
  ])("%s erfuellt WCAG AA fuer Text", (_name, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(WCAG_AA.text);
  });
});

describe("Tokens in globals.css sind aus der Palette abgeleitet", () => {
  it("dunkle Markendarstellung (Standard): exakt die vorgegebenen Farben", () => {
    expect(dark.bg).toBe(lower(BRAND_COLORS.luxuryBlack));
    expect(dark.surface).toBe(lower(BRAND_COLORS.softAnthracite));
    expect(dark.brand).toBe(lower(BRAND_COLORS.deepBlack));
    expect(dark.accent).toBe(lower(BRAND_COLORS.signatureGold));
    expect(dark["accent-hover"]).toBe(lower(BRAND_COLORS.goldHighlight));
    expect(dark.ring).toBe(lower(BRAND_COLORS.signatureGold));
    expect(dark.fg).toBe(lower(BRAND_COLORS.warmIvory));
    expect(dark["fg-subtle"]).toBe(lower(BRAND_COLORS.silverGrey));
    expect(dark.border).toBe(lower(BRAND_COLORS.subtleBorder));
    expect(dark["accent-fg"]).toBe(lower(BRAND_COLORS.luxuryBlack));
  });

  it("helle Variante: Tiefenstaffelung und schwarze Markenflaeche", () => {
    expect(light.brand).toBe(lower(BRAND_COLORS.deepBlack));
    expect(light["brand-fg"]).toBe(lower(BRAND_COLORS.warmIvory));
    expect(luminance(light.bg as string)).toBeLessThan(
      luminance(light.surface as string),
    );
    expect(luminance(dark.bg as string)).toBeLessThan(
      luminance(dark.surface as string),
    );
    expect(luminance(dark.surface as string)).toBeLessThan(
      luminance(dark["surface-muted"] as string),
    );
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
      expect(
        contrast(f as string, b as string),
        `${f} auf ${b}`,
      ).toBeGreaterThanOrEqual(minimum);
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
      expect(contrast(colors[fg], colors[bg])).toBeGreaterThanOrEqual(
        WCAG_AA.text,
      );
    });
  }

  it("verwendet die OMLIVO-Grundfarben", () => {
    expect(EMAIL_COLORS.page).toBe(BRAND_COLORS.warmIvory);
    expect(EMAIL_COLORS.brand).toBe(BRAND_COLORS.deepBlack);
    expect(EMAIL_COLORS.brandText).toBe(BRAND_COLORS.signatureGold);
    expect(EMAIL_COLORS_DARK.page).toBe(BRAND_COLORS.luxuryBlack);
    expect(EMAIL_COLORS_DARK.card).toBe(BRAND_COLORS.softAnthracite);
    expect(EMAIL_COLORS_DARK.accent).toBe(BRAND_COLORS.signatureGold);
  });
});
