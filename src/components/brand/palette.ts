/**
 * OMLIVO-Markenpalette (rein, ohne Abhaengigkeiten - auch fuer E-Mails und Tests).
 *
 * Die acht Grundfarben sind verbindlich vorgegeben. Alle Oberflaechen-Tokens in src/app/globals.css sind daraus
 * abgeleitet; E-Mails verwenden EMAIL_COLORS, weil Mail-Programme keine CSS-Variablen kennen.
 * Kontraste (WCAG 2.x AA) werden in palette.test.ts nachgewiesen.
 */

export const BRAND_COLORS = {
  /** Luxury Black - Haupthintergrund. */
  luxuryBlack: "#141414",
  /** Soft Anthracite - Produktkarten und Flaechen. */
  softAnthracite: "#202020",
  /** Deep Black - Navigation, Markenbaender. */
  deepBlack: "#101010",
  /** Signature Gold - Markenfarbe, Primaeraktionen, Fokus. */
  signatureGold: "#D4AF37",
  /** Gold Highlight - goldene Hervorhebungen, Hover. */
  goldHighlight: "#F5D778",
  /** Warm Ivory - Haupttexte. */
  warmIvory: "#F5F2EB",
  /** Silver Grey - Nebeninformationen. */
  silverGrey: "#A6A6A6",
  /** Dezente Rahmen. */
  subtleBorder: "#343434",
} as const;

export type BrandColor = keyof typeof BRAND_COLORS;

/** Farben der Markenflaeche je Modus (entspricht --logo-mark, --logo-mark-fg, --logo-accent in globals.css). */
export const LOGO_COLORS = {
  light: {
    mark: BRAND_COLORS.deepBlack,
    markForeground: BRAND_COLORS.warmIvory,
    accent: BRAND_COLORS.signatureGold,
  },
  dark: {
    mark: BRAND_COLORS.deepBlack,
    markForeground: BRAND_COLORS.warmIvory,
    accent: BRAND_COLORS.signatureGold,
  },
} as const;

/**
 * Farben fuer HTML-E-Mails (nur Inline-Styles). Grundentwurf hell (in jedem Mail-Programm gut lesbar) mit
 * schwarzem Markenkopf in Gold; Mail-Programme mit Dunkelmodus erhalten ueber
 * @media (prefers-color-scheme: dark) die OMLIVO-Farben aus EMAIL_COLORS_DARK.
 */
export const EMAIL_COLORS = {
  page: BRAND_COLORS.warmIvory,
  card: "#FFFFFF",
  text: "#1D1B17",
  muted: "#514B42",
  line: "#E5DFD1",
  /** Dunkles Gold: Schrift- und Buttonfarbe auf hellem Grund (Signature Gold waere als Text zu hell). */
  accent: "#7F5C12",
  accentText: "#FFFFFF",
  brand: BRAND_COLORS.deepBlack,
  brandText: BRAND_COLORS.signatureGold,
  codeBackground: "#EFE9DC",
} as const;

export const EMAIL_COLORS_DARK = {
  page: BRAND_COLORS.luxuryBlack,
  card: BRAND_COLORS.softAnthracite,
  text: BRAND_COLORS.warmIvory,
  muted: "#CFCAC0",
  line: BRAND_COLORS.subtleBorder,
  accent: BRAND_COLORS.signatureGold,
  accentText: BRAND_COLORS.luxuryBlack,
  brand: BRAND_COLORS.deepBlack,
  brandText: BRAND_COLORS.signatureGold,
  codeBackground: "#2A2A2A",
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
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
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
export function meetsAA(
  foreground: string,
  background: string,
  use: keyof typeof WCAG_AA = "text",
): boolean {
  return contrast(foreground, background) >= WCAG_AA[use];
}
