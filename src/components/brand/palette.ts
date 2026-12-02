/**
 * NEXORA-Markenpalette "Premium European Retail" (rein, ohne Abhaengigkeiten - auch fuer E-Mails und Tests).
 *
 * Die fuenf Grundfarben sind fest vorgegeben. Alle Oberflaechen-Tokens in src/app/globals.css sind daraus
 * abgeleitet; E-Mails verwenden EMAIL_COLORS, weil Mail-Programme keine CSS-Variablen kennen.
 * Kontraste (WCAG 2.x AA) werden in palette.test.ts nachgewiesen.
 */

export const BRAND_COLORS = {
  /** Deep Emerald - Markenflaechen, Logo-Zeichen, dunkle Akzentbaender. */
  deepEmerald: "#102B27",
  /** Modern Green - Primaeraktionen, Links, Fokus (heller Modus). */
  modernGreen: "#176B53",
  /** Warm Ivory - Seitenhintergrund (heller Modus), Schrift auf Deep Emerald. */
  warmIvory: "#F6F5F0",
  /** Pure White - Karten, Dialoge, Schrift auf Modern Green. */
  pureWhite: "#FFFFFF",
  /** Anthracite - Fliesstext (heller Modus). */
  anthracite: "#202323",
} as const;

export type BrandColor = keyof typeof BRAND_COLORS;

/** Farben des Logo-Zeichens je Modus (entspricht --logo-mark, --logo-mark-fg, --logo-accent in globals.css). */
export const LOGO_COLORS = {
  light: { mark: BRAND_COLORS.deepEmerald, markForeground: BRAND_COLORS.warmIvory, accent: "#5CCAA3" },
  dark: { mark: BRAND_COLORS.modernGreen, markForeground: BRAND_COLORS.pureWhite, accent: "#A6E8CF" },
} as const;

/**
 * Farben fuer HTML-E-Mails (nur Inline-Styles). Heller Grundentwurf; Mail-Programme mit Dunkelmodus
 * erhalten ueber @media (prefers-color-scheme: dark) die Werte aus EMAIL_COLORS_DARK.
 */
export const EMAIL_COLORS = {
  page: BRAND_COLORS.warmIvory,
  card: BRAND_COLORS.pureWhite,
  text: BRAND_COLORS.anthracite,
  muted: "#4C5250",
  line: "#E0DDD3",
  accent: BRAND_COLORS.modernGreen,
  accentText: BRAND_COLORS.pureWhite,
  brand: BRAND_COLORS.deepEmerald,
  brandText: BRAND_COLORS.warmIvory,
  codeBackground: "#ECEAE2",
} as const;

export const EMAIL_COLORS_DARK = {
  page: "#0C1513",
  card: "#121E1B",
  text: BRAND_COLORS.warmIvory,
  muted: "#BCC5C1",
  line: "#263834",
  accent: "#5CCAA3",
  accentText: "#0C1513",
  brand: "#143A33",
  brandText: BRAND_COLORS.warmIvory,
  codeBackground: "#192825",
} as const satisfies Record<keyof typeof EMAIL_COLORS, string>;

/* ------------------------------------------------------------------ */
/* WCAG-Kontrast                                                       */
/* ------------------------------------------------------------------ */

/** Mindestkontraste nach WCAG 2.x Stufe AA. */
export const WCAG_AA = {
  /** Normaler Text. */
  text: 4.5,
  /** Grosser Text (ab 24px bzw. 18.66px fett) und Bedienelemente/Grafik (1.4.11). */
  large: 3,
  ui: 3,
} as const;

function channels(hex: string): [number, number, number] {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  const raw = match?.[1];
  if (!raw) throw new Error(`Keine Hex-Farbe: "${hex}"`);
  const full = raw.length === 3 ? [...raw].map((c) => c + c).join("") : raw;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

function linearize(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Relative Leuchtdichte nach WCAG 2.x (0 = schwarz, 1 = weiss). */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/** Kontrastverhaeltnis zweier Farben (1 bis 21), unabhaengig von der Reihenfolge. */
export function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** true, wenn die Kombination WCAG AA fuer die Verwendungsart erfuellt. */
export function meetsAA(foreground: string, background: string, use: keyof typeof WCAG_AA = "text"): boolean {
  return contrast(foreground, background) >= WCAG_AA[use];
}
