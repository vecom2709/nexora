import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { installTsxLoader, loadModule } from "@/lib/ui/test-loader";
import { BRAND_NAME, BRAND_TAGLINE, isBrandName } from "./geometry";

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

describe("Marke", () => {
  it("erkennt den Markennamen", () => {
    expect(isBrandName("OMLIVO")).toBe(true);
    expect(isBrandName("  Omlivo – Infinite Possibilities ")).toBe(true);
    expect(isBrandName("omlivo shop")).toBe(true);
    expect(isBrandName("Omlivos")).toBe(false);
    expect(isBrandName("NEXORA")).toBe(false);
    expect(isBrandName("")).toBe(false);
    expect(isBrandName(null)).toBe(false);
  });

  it("Name und englischer Slogan sind in allen Sprachen gleich", () => {
    expect(BRAND_NAME).toBe("OMLIVO");
    expect(BRAND_TAGLINE).toBe("INFINITE POSSIBILITIES");
  });
});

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
  return {
    width: 1 + file.readUIntLE(24, 3),
    height: 1 + file.readUIntLE(27, 3),
    alpha: (flags & 0x10) !== 0,
  };
}

describe("Logo-Dateien (originales OMLIVO-Logo, freigestellt)", () => {
  it.each([
    ["omlivo-mark.webp", 197, 192],
    ["omlivo-wordmark.webp", 411, 64],
    ["omlivo-slogan.webp", 556, 24],
    ["omlivo-logo.webp", 720, 725],
  ])(
    "public/brand/%s ist ein freigestelltes WebP in %ix%i (entspricht logo.tsx)",
    (file, width, height) => {
      expect(webpHeader(read("public", "brand", file))).toEqual({
        width,
        height,
        alpha: true,
      });
      const source = read("src", "components", "brand", "logo.tsx")
        .toString("utf8")
        .replace(/\s+/g, " ");
      expect(source).toMatch(
        new RegExp(
          `"/brand/${file.replace(".", "\.")}", width: ${width}, height: ${height},? \}`,
        ),
      );
    },
  );

  it("Originalvorlage und Erzeugungsskript liegen im Projekt", () => {
    expect(
      existsSync(
        path.join(root, "assets", "brand", "omlivo-logo-original.jpg"),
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

  it("keine SVG-Icons und keine alten NEXORA-Logodateien (sonst gewinnen sie bzw. tauchen wieder auf)", () => {
    expect(
      existsSync(path.join(root, "public", "brand", "nexora-logo.webp")),
    ).toBe(false);
    expect(existsSync(path.join(root, "src", "app", "icon.svg"))).toBe(false);
    expect(existsSync(path.join(root, "public", "favicon.svg"))).toBe(false);
  });
});

const canLoad = installTsxLoader();
const describeRender = canLoad ? describe : describe.skip;

describeRender("Logo-Komponenten", () => {
  const { BrandLogo, OmlivoMark } = canLoad
    ? loadModule<typeof import("./logo")>("src/components/brand/logo.tsx")
    : ({} as typeof import("./logo"));

  it("zeigt fuer OMLIVO Zeichen und Schriftzug als dekorative Bilder, der Name bleibt einmal lesbar", () => {
    const html = renderToStaticMarkup(
      h(BrandLogo, { name: "OMLIVO", tagline: "Verwaltung" }),
    );
    expect(html).toContain("/brand/omlivo-mark.webp");
    expect(html).toContain("/brand/omlivo-wordmark.webp");
    expect(html).toContain('alt=""');
    expect(html).toContain('<span class="sr-only">OMLIVO</span>');
    expect(html).toContain("Verwaltung");
  });

  it("die volle Variante zeigt das ganze Logo", () => {
    const html = renderToStaticMarkup(
      h(BrandLogo, { name: "OMLIVO", variant: "full" }),
    );
    expect(html).toContain("/brand/omlivo-logo.webp");
    expect(html).not.toContain("omlivo-wordmark");
    expect(html).toContain('<span class="sr-only">OMLIVO</span>');
  });

  it("zeigt bei anderem Shopnamen den Namen als Text (ohne doppelte Ansage, ohne Logo)", () => {
    const html = renderToStaticMarkup(h(BrandLogo, { name: "Bottega Rossi" }));
    expect(html).toContain("Bottega Rossi");
    expect(html).not.toContain("/brand/");
    expect(html).not.toContain("sr-only");
  });

  it("nur Zeichen: Name bleibt fuer Screenreader; Grafik mit Titel ist benannt", () => {
    const html = renderToStaticMarkup(
      h(BrandLogo, { name: "OMLIVO", markOnly: true }),
    );
    expect(html).toContain("omlivo-mark");
    expect(html).not.toContain("omlivo-wordmark");
    expect(html).toContain('<span class="sr-only">OMLIVO</span>');
    const titled = renderToStaticMarkup(h(OmlivoMark, { title: "OMLIVO" }));
    expect(titled).toContain('alt="OMLIVO"');
    expect(titled).not.toContain("aria-hidden");
  });
});
