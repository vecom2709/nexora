import { readFileSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { installTsxLoader, loadModule } from "@/lib/ui/test-loader";
import { MARK_DOT, MARK_POINTS, MARK_SIZE, isNexoraName, markSvg, wordmarkGeometry } from "./geometry";
import { APPLE_ICON_SIZE, crc32, encodePng, renderMarkPixels, scanlines } from "./raster";

const root = process.cwd();
const read = (...parts: string[]) => readFileSync(path.join(root, ...parts));

/** IDAT-Daten einer PNG-Datei entpacken (alle IDAT-Bloecke zusammen). */
function pngInfo(file: Buffer): { width: number; height: number; colorType: number; data: Buffer } {
  expect([...file.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = -1;
  const idat: Buffer[] = [];
  while (offset < file.length) {
    const length = file.readUInt32BE(offset);
    const type = file.subarray(offset + 4, offset + 8).toString("ascii");
    const data = file.subarray(offset + 8, offset + 8 + length);
    const crc = file.readUInt32BE(offset + 8 + length);
    expect(crc32(file.subarray(offset + 4, offset + 8 + length)), `CRC ${type}`).toBe(crc);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9] ?? -1;
    }
    if (type === "IDAT") idat.push(data);
    offset += 12 + length;
  }
  return { width, height, colorType, data: inflateSync(Buffer.concat(idat)) };
}

describe("Logo-Geometrie", () => {
  it("haelt Linienzug und Knotenpunkt innerhalb des Zeichens mit Rand", () => {
    for (const [x, y] of MARK_POINTS) {
      expect(x).toBeGreaterThan(12);
      expect(x).toBeLessThan(MARK_SIZE - 12);
      expect(y).toBeGreaterThan(12);
      expect(y).toBeLessThan(MARK_SIZE - 12);
    }
    expect(MARK_DOT.cy - MARK_DOT.r).toBeGreaterThan(8);
    // Der Knoten sitzt am Ende des Linienzugs.
    expect(MARK_POINTS.at(-1)).toEqual([MARK_DOT.cx, MARK_DOT.cy]);
  });

  it("baut die Wortmarke aus sechs Buchstaben mit gueltigem Pfad", () => {
    const { d, width, viewBox } = wordmarkGeometry();
    expect(d.match(/M/g)?.length).toBeGreaterThanOrEqual(6);
    expect(d).toMatch(/^[MLHVAa0-9 .\-]+$/);
    expect(width).toBeGreaterThan(100);
    expect(width).toBeLessThan(120);
    const [, , w, hgt] = viewBox.split(" ").map(Number);
    expect(w).toBeGreaterThan(width);
    expect(hgt).toBeGreaterThan(20);
  });

  it("erkennt den Markennamen", () => {
    expect(isNexoraName("NEXORA")).toBe(true);
    expect(isNexoraName("  Nexora – Smart Shopping ")).toBe(true);
    expect(isNexoraName("nexora shop")).toBe(true);
    expect(isNexoraName("Nexorama")).toBe(false);
    expect(isNexoraName("Mein Laden")).toBe(false);
    expect(isNexoraName("")).toBe(false);
    expect(isNexoraName(null)).toBe(false);
  });
});

describe("Icon-Dateien", () => {
  it("src/app/icon.svg und public/favicon.svg entsprechen exakt der Geometrie", () => {
    const expected = markSvg();
    expect(read("src", "app", "icon.svg").toString("utf8")).toBe(expected);
    expect(read("public", "favicon.svg").toString("utf8")).toBe(expected);
    expect(expected).toContain("prefers-color-scheme: dark");
    expect(expected).not.toMatch(/<script|href=|xlink/i);
  });

  it("src/app/apple-icon.png ist ein gueltiges 180x180-RGBA-PNG und Pixel fuer Pixel das Zeichen", () => {
    const info = pngInfo(read("src", "app", "apple-icon.png"));
    expect(info.width).toBe(APPLE_ICON_SIZE);
    expect(info.height).toBe(APPLE_ICON_SIZE);
    expect(info.colorType).toBe(6);
    const expected = scanlines(renderMarkPixels(APPLE_ICON_SIZE, { rounded: false }), APPLE_ICON_SIZE);
    expect(info.data.equals(expected)).toBe(true);
  });

  it("das Apple-Icon ist voll deckend (das System maskiert selbst)", () => {
    const pixels = renderMarkPixels(APPLE_ICON_SIZE, { rounded: false });
    for (let i = 3; i < pixels.length; i += 4) expect(pixels[i]).toBe(255);
  });

  it("das abgerundete Zeichen ist in den Ecken transparent und in der Mitte deckend", () => {
    const size = 64;
    const pixels = renderMarkPixels(size);
    expect(pixels[3]).toBe(0);
    expect(pixels[(32 * size + 32) * 4 + 3]).toBe(255);
  });

  it("kodiert PNGs mit korrekten Pruefsummen", () => {
    const png = encodePng(renderMarkPixels(16), 16);
    const info = pngInfo(png);
    expect(info.width).toBe(16);
    expect(crc32(Buffer.from("IEND", "ascii"))).toBe(0xae426082);
  });
});

const canLoad = installTsxLoader();
const describeRender = canLoad ? describe : describe.skip;

describeRender("Logo-Komponenten", () => {
  const { BrandLogo, NexoraMark, NexoraWordmark } = canLoad
    ? loadModule<typeof import("./logo")>("src/components/brand/logo.tsx")
    : ({} as typeof import("./logo"));

  it("zeigt fuer NEXORA die Wortmarke und behaelt den Namen als Text", () => {
    const html = renderToStaticMarkup(h(BrandLogo, { name: "NEXORA", tagline: "Smart Shopping" }));
    expect(html).toContain('<span class="sr-only">NEXORA</span>');
    expect(html).toContain("Smart Shopping");
    expect(html.match(/<svg/g)?.length).toBe(2);
    expect(html).toContain("var(--logo-mark)");
    expect(html).toContain('stroke="currentColor"');
  });

  it("zeigt bei anderem Shopnamen den Namen statt der Wortmarke", () => {
    const html = renderToStaticMarkup(h(BrandLogo, { name: "Bottega Rossi" }));
    expect(html).toContain("Bottega Rossi");
    expect(html.match(/<svg/g)?.length).toBe(1);
  });

  it("markiert Grafiken ohne Titel als dekorativ und mit Titel als benanntes Bild", () => {
    expect(renderToStaticMarkup(h(NexoraMark, {}))).toContain('aria-hidden="true"');
    const titled = renderToStaticMarkup(h(NexoraWordmark, { title: "NEXORA" }));
    expect(titled).toContain('role="img"');
    expect(titled).toContain('aria-label="NEXORA"');
    expect(titled).toContain("<title>NEXORA</title>");
  });

  it("nur Zeichen: Name bleibt fuer Screenreader", () => {
    const html = renderToStaticMarkup(h(BrandLogo, { name: "NEXORA", markOnly: true }));
    expect(html.match(/<svg/g)?.length).toBe(1);
    expect(html).toContain('<span class="sr-only">NEXORA</span>');
  });
});
