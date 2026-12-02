/**
 * Rastert das NEXORA-Zeichen ohne Zusatzpakete zu einem PNG (fuer src/app/apple-icon.png).
 * Nur fuer Node (Tests, Erzeugung) - nicht in Client-Komponenten importieren.
 *
 * Neu erzeugen (nach Aenderung der Geometrie oder Farben), schreibt auch icon.svg und favicon.svg:
 *   npx tsx src/components/brand/raster.ts
 * Der Test brand.test.ts prueft, dass die eingecheckten Dateien exakt der Geometrie entsprechen.
 */

import { deflateSync } from "node:zlib";
import { MARK_DOT, MARK_POINTS, MARK_RADIUS, MARK_SIZE, MARK_STROKE, markSvg, type MarkColors } from "./geometry";
import { LOGO_COLORS } from "./palette";

/** Kantenlaenge des Apple-Touch-Icons. */
export const APPLE_ICON_SIZE = 180;
/** Unterabtastung je Achse fuer weiche Kanten (4 x 4 = 16 Proben je Pixel). */
const SAMPLES = 4;

type Rgba = [number, number, number, number];

function hexToRgba(hex: string): Rgba {
  const value = hex.replace("#", "");
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16), 255];
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function insideRoundedSquare(x: number, y: number, radius: number): boolean {
  if (x < 0 || y < 0 || x > MARK_SIZE || y > MARK_SIZE) return false;
  const cx = Math.min(Math.max(x, radius), MARK_SIZE - radius);
  const cy = Math.min(Math.max(y, radius), MARK_SIZE - radius);
  return Math.hypot(x - cx, y - cy) <= radius;
}

/** Farbe an einer Stelle in Zeichen-Koordinaten (0..64); null = transparent. */
function sample(x: number, y: number, colors: { mark: Rgba; fg: Rgba; accent: Rgba }, radius: number): Rgba | null {
  if (!insideRoundedSquare(x, y, radius)) return null;
  if (Math.hypot(x - MARK_DOT.cx, y - MARK_DOT.cy) <= MARK_DOT.r) return colors.accent;
  for (let i = 1; i < MARK_POINTS.length; i++) {
    const a = MARK_POINTS[i - 1];
    const b = MARK_POINTS[i];
    if (a && b && distanceToSegment(x, y, a[0], a[1], b[0], b[1]) <= MARK_STROKE / 2) return colors.fg;
  }
  return colors.mark;
}

/**
 * Rohe RGBA-Pixel des Zeichens (Zeile fuer Zeile). `rounded: false` fuellt das ganze Quadrat (Apple-Icons
 * werden vom System selbst maskiert).
 */
export function renderMarkPixels(size: number, { colors = LOGO_COLORS.light, rounded = true }: { colors?: MarkColors; rounded?: boolean } = {}): Uint8Array {
  const palette = { mark: hexToRgba(colors.mark), fg: hexToRgba(colors.markForeground), accent: hexToRgba(colors.accent) };
  const radius = rounded ? MARK_RADIUS : 0;
  const scale = MARK_SIZE / size;
  const pixels = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const color = sample((px + (sx + 0.5) / SAMPLES) * scale, (py + (sy + 0.5) / SAMPLES) * scale, palette, radius);
          if (!color) continue;
          r += color[0];
          g += color[1];
          b += color[2];
          a += 255;
        }
      }
      const offset = (py * size + px) * 4;
      const covered = a / 255;
      pixels[offset] = covered ? Math.round(r / covered) : 0;
      pixels[offset + 1] = covered ? Math.round(g / covered) : 0;
      pixels[offset + 2] = covered ? Math.round(b / covered) : 0;
      pixels[offset + 3] = Math.round(a / (SAMPLES * SAMPLES));
    }
  }
  return pixels;
}

/* ------------------------------------------------------------------ */
/* PNG-Kodierung (RFC 2083)                                            */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** Zeilen mit Filterbyte 0 (keine Vorhersage) - so bleibt die Pixelpruefung im Test einfach. */
export function scanlines(pixels: Uint8Array, size: number): Buffer {
  const stride = size * 4;
  const out = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    out[y * (stride + 1)] = 0;
    out.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  return out;
}

export function encodePng(pixels: Uint8Array, size: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // Bittiefe
  header[9] = 6; // RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(scanlines(pixels, size), { level: 9 })),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

/** Apple-Touch-Icon: volles Quadrat in Deep Emerald, ohne Transparenz. */
export function renderAppleIcon(): Buffer {
  return encodePng(renderMarkPixels(APPLE_ICON_SIZE, { rounded: false }), APPLE_ICON_SIZE);
}

// Direkter Aufruf (npx tsx src/components/brand/raster.ts): alle Icon-Dateien neu schreiben.
if (typeof process !== "undefined" && process.argv[1] && /raster\.ts$/.test(process.argv[1])) {
  void import("node:fs").then(({ writeFileSync }) => {
    writeFileSync("src/app/apple-icon.png", renderAppleIcon());
    writeFileSync("src/app/icon.svg", markSvg());
    writeFileSync("public/favicon.svg", markSvg());
    console.log("src/app/apple-icon.png, src/app/icon.svg, public/favicon.svg geschrieben");
  });
}
