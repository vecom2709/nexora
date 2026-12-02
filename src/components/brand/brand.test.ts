import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { installTsxLoader, loadModule } from "@/lib/ui/test-loader";
import { BRAND_TAGLINE, isNexoraName } from "./geometry";

const root = process.cwd();
const read = (...parts: string[]) => readFileSync(path.join(root, ...parts));

/** Breite, Hoehe und Farbtyp aus dem IHDR-Block einer PNG-Datei. */
function pngHeader(file: Buffer): {
  width: number;
  height: number;
  colorType: number;
} {
  expect([...file.subarray(0, 8)]).toEqual([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  expect(file.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return {
    width: file.readUInt32BE(16),
    height: file.readUInt32BE(20),
    colorType: file[25] ?? -1,
  };
}

/** Breite, Hoehe und Alpha-Kennung einer erweiterten WebP-Datei (VP8X). */
function webpHeader(file: Buffer): {
  width: number;
  height: number;
  alpha: boolean;
} {
  expect(file.subarray(0, 4).toString("ascii")).toBe("RIFF");
  expect(file.subarray(8, 12).toString("ascii")).toBe("WEBP");
  expect(file.subarray(12, 16).toString("ascii")).toBe("VP8X");
  const flags = file[20] ?? 0;
  const width = 1 + file.readUIntLE(24, 3);
  const height = 1 + file.readUIntLE(27, 3);
  return { width, height, alpha: (flags & 0x10) !== 0 };
}

describe("Marke", () => {
  it("erkennt den Markennamen", () => {
    expect(isNexoraName("NEXORA")).toBe(true);
    expect(isNexoraName("  Nexora – Beyond Tomorrow ")).toBe(true);
    expect(isNexoraName("nexora shop")).toBe(true);
    expect(isNexoraName("Nexorama")).toBe(false);
    expect(isNexoraName("Mein Laden")).toBe(false);
    expect(isNexoraName("")).toBe(false);
    expect(isNexoraName(null)).toBe(false);
  });

  it("verwendet den Markenzusatz aus dem Firmenlogo", () => {
    expect(BRAND_TAGLINE).toBe("Beyond Tomorrow");
  });
});

describe("Logo-Dateien", () => {
  it.each([
    ["nexora-mark.webp", 213, 128],
    ["nexora-wordmark.webp", 505, 48],
    ["nexora-logo.webp", 720, 433],
  ])(
    "public/brand/%s ist ein freigestelltes WebP in %ix%i (entspricht logo.tsx)",
    (file, width, height) => {
      const info = webpHeader(read("public", "brand", file));
      expect(info).toEqual({ width, height, alpha: true });
      // Leerraum vereinheitlichen, damit Zeilenumbrueche des Formatierers keine Rolle spielen.
      const source = read("src", "components", "brand", "logo.tsx")
        .toString("utf8")
        .replace(/\s+/g, " ");
      expect(source).toMatch(
        new RegExp(
          `"/brand/${file.replace(".", "\\.")}", width: ${width}, height: ${height},? \\}`,
        ),
      );
    },
  );

  it("die Originalvorlage und das Erzeugungsskript liegen im Projekt", () => {
    expect(
      existsSync(
        path.join(root, "assets", "brand", "nexora-logo-original.jpg"),
      ),
    ).toBe(true);
    expect(
      existsSync(path.join(root, "assets", "brand", "make-logo-assets.py")),
    ).toBe(true);
  });
});

describe("Icon-Dateien", () => {
  it("src/app/icon.png ist ein 512x512-PNG", () => {
    const info = pngHeader(read("src", "app", "icon.png"));
    expect([info.width, info.height]).toEqual([512, 512]);
  });

  it("src/app/apple-icon.png ist 180x180 und ohne Alphakanal (das System maskiert selbst)", () => {
    const info = pngHeader(read("src", "app", "apple-icon.png"));
    expect([info.width, info.height]).toEqual([180, 180]);
    expect(info.colorType).toBe(2);
  });

  it("src/app/favicon.ico ist eine ICO-Datei mit mehreren Groessen", () => {
    const ico = read("src", "app", "favicon.ico");
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(2);
  });

  it("die alten SVG-Icons sind entfernt (sonst gewinnen sie gegenueber den PNG-Icons)", () => {
    expect(existsSync(path.join(root, "src", "app", "icon.svg"))).toBe(false);
    expect(existsSync(path.join(root, "public", "favicon.svg"))).toBe(false);
  });
});

const canLoad = installTsxLoader();
const describeRender = canLoad ? describe : describe.skip;

describeRender("Logo-Komponenten", () => {
  const { BrandLogo, NexoraMark } = canLoad
    ? loadModule<typeof import("./logo")>("src/components/brand/logo.tsx")
    : ({} as typeof import("./logo"));

  it("zeigt fuer NEXORA Zeichen und Schriftzug auf der Plakette und behaelt den Namen als Text", () => {
    const html = renderToStaticMarkup(
      h(BrandLogo, { name: "NEXORA", tagline: "Verwaltung" }),
    );
    expect(html).toContain("logo-plaque");
    expect(html).toContain("/brand/nexora-mark.webp");
    expect(html).toContain("/brand/nexora-wordmark.webp");
    expect(html).toContain('<span class="sr-only">NEXORA</span>');
    expect(html).toContain("Verwaltung");
  });

  it("zeigt bei anderem Shopnamen den Namen als Text statt des Schriftzugs (ohne doppelte Ansage)", () => {
    const html = renderToStaticMarkup(h(BrandLogo, { name: "Bottega Rossi" }));
    expect(html).toContain("Bottega Rossi");
    expect(html).not.toContain("nexora-wordmark");
    expect(html).not.toContain("sr-only");
  });

  it("die volle Variante zeigt das ganze Logo", () => {
    const html = renderToStaticMarkup(
      h(BrandLogo, { name: "NEXORA", variant: "full" }),
    );
    expect(html).toContain("/brand/nexora-logo.webp");
    expect(html).toContain('<span class="sr-only">NEXORA</span>');
  });

  it("Grafiken ohne Titel sind dekorativ, mit Titel benannt", () => {
    const plain = renderToStaticMarkup(h(NexoraMark, {}));
    expect(plain).toContain('alt=""');
    expect(plain).toContain('aria-hidden="true"');
    const titled = renderToStaticMarkup(h(NexoraMark, { title: "NEXORA" }));
    expect(titled).toContain('alt="NEXORA"');
    expect(titled).not.toContain("aria-hidden");
  });

  it("nur Zeichen: Name bleibt fuer Screenreader", () => {
    const html = renderToStaticMarkup(
      h(BrandLogo, { name: "NEXORA", markOnly: true }),
    );
    expect(html).toContain("nexora-mark");
    expect(html).not.toContain("nexora-wordmark");
    expect(html).toContain('<span class="sr-only">NEXORA</span>');
  });
});
