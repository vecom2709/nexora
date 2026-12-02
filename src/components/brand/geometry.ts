/**
 * Geometrie des NEXORA-Logos (rein, eine einzige Quelle fuer React-Komponente, icon.svg, favicon und PNG).
 *
 * Zeichen: abgerundetes Quadrat in Deep Emerald, darin ein monolinearer Linienzug in Form eines "N", der in
 * einem hellgruenen Knotenpunkt endet ("verbundenes, smartes Einkaufen"). Bewusst eigenstaendig und schlicht.
 * Wortmarke: geometrische Monoline-Versalien N E X O R A mit grosszuegiger Laufweite.
 */

import { LOGO_COLORS } from "./palette";

/** Markenzusatz (in allen Sprachen gleich, Teil der Marke - keine Uebersetzung). */
export const BRAND_TAGLINE = "Smart Shopping";

/** Kantenlaenge des Zeichens in SVG-Einheiten. */
export const MARK_SIZE = 64;
export const MARK_RADIUS = 16;
export const MARK_STROKE = 5.5;
/** Linienzug des "N" (runde Enden und Ecken). */
export const MARK_POINTS: readonly (readonly [number, number])[] = [
  [21, 44],
  [21, 20],
  [43, 44],
  [43, 20],
];
/** Knotenpunkt am Ende des Linienzugs. */
export const MARK_DOT = { cx: 43, cy: 20, r: 5.25 } as const;

export function markPathData(): string {
  return MARK_POINTS.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x} ${y}`).join(" ");
}

export type MarkColors = { mark: string; markForeground: string; accent: string };

/**
 * Vollstaendiges SVG des Zeichens als Text (fuer src/app/icon.svg und public/favicon.svg).
 * Mit `adaptive` wechselt die Grafik bei dunkler Systemeinstellung auf die Farben des Dunkelmodus.
 */
export function markSvg({ colors = LOGO_COLORS.light, adaptive = true, title = "NEXORA" }: { colors?: MarkColors; adaptive?: boolean; title?: string } = {}): string {
  const dark = LOGO_COLORS.dark;
  const style = adaptive
    ? `<style>@media (prefers-color-scheme: dark){.m{fill:${dark.mark}}.f{stroke:${dark.markForeground}}.a{fill:${dark.accent}}}</style>`
    : "";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MARK_SIZE} ${MARK_SIZE}" role="img" aria-label="${title}">`,
    `<title>${title}</title>`,
    style,
    `<rect class="m" width="${MARK_SIZE}" height="${MARK_SIZE}" rx="${MARK_RADIUS}" fill="${colors.mark}"/>`,
    `<path class="f" d="${markPathData()}" fill="none" stroke="${colors.markForeground}" stroke-width="${MARK_STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<circle class="a" cx="${MARK_DOT.cx}" cy="${MARK_DOT.cy}" r="${MARK_DOT.r}" fill="${colors.accent}"/>`,
    `</svg>`,
    "",
  ]
    .filter(Boolean)
    .join("\n");
}

/* ------------------------------------------------------------------ */
/* Wortmarke                                                           */
/* ------------------------------------------------------------------ */

/** Versalhoehe der Wortmarke in SVG-Einheiten. */
export const WORDMARK_CAP = 20;
export const WORDMARK_STROKE = 2.4;
const GAP = 5;

type Glyph = { width: number; path: (x: number) => string };

const GLYPHS: Record<"N" | "E" | "X" | "O" | "R" | "A", Glyph> = {
  N: { width: 13, path: (x) => `M${x} 20V0L${x + 13} 20V0` },
  E: { width: 11, path: (x) => `M${x + 11} 0H${x}V20H${x + 11}M${x} 10H${x + 9.5}` },
  X: { width: 13, path: (x) => `M${x} 0L${x + 13} 20M${x + 13} 0L${x} 20` },
  // Leichter Ueberhang des O (optisch gleich hoch wie die geraden Buchstaben).
  O: { width: 20.8, path: (x) => `M${x} 10a10.4 10.4 0 1 0 20.8 0a10.4 10.4 0 1 0 -20.8 0` },
  R: { width: 12, path: (x) => `M${x} 20V0H${x + 6.5}a5.5 5.5 0 0 1 0 11H${x}M${x + 6.5} 11L${x + 12} 20` },
  A: { width: 15, path: (x) => `M${x} 20L${x + 7.5} 0L${x + 15} 20M${x + 2.85} 12.4H${x + 12.15}` },
};

const WORD = ["N", "E", "X", "O", "R", "A"] as const;

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Pfad und Abmessungen der Wortmarke "NEXORA" (Ursprung oben links, Strich mittig auf den Konturen). */
export function wordmarkGeometry(): { d: string; width: number; height: number; viewBox: string } {
  let x = 0;
  const parts: string[] = [];
  WORD.forEach((letter, index) => {
    const glyph = GLYPHS[letter];
    parts.push(glyph.path(round(x)));
    x += glyph.width + (index < WORD.length - 1 ? GAP : 0);
  });
  const pad = WORDMARK_STROKE;
  const width = round(x);
  return {
    d: parts.join(""),
    width,
    height: WORDMARK_CAP,
    viewBox: `${-pad} ${-pad} ${round(width + pad * 2)} ${WORDMARK_CAP + pad * 2}`,
  };
}

/**
 * true, wenn der konfigurierte Shopname die Marke NEXORA ist (z. B. "NEXORA", "Nexora – Smart Shopping").
 * Nur dann zeigt das Logo die gezeichnete Wortmarke; sonst steht der Shopname als Text neben dem Zeichen.
 */
export function isNexoraName(name: string | null | undefined): boolean {
  if (!name) return false;
  const normalized = name.normalize("NFKC").trim().toLowerCase();
  return /^nexora(?![a-z0-9])/.test(normalized);
}
