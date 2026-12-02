import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe as describeBase, expect, it } from "vitest";
import { installTsxLoader, loadModule } from "@/lib/ui/test-loader";

const canLoad = installTsxLoader();
const describe = canLoad ? describeBase : describeBase.skip;
const mod = canLoad ? loadModule<typeof import("./product-tile")>("src/components/ui/product-tile.tsx") : ({} as typeof import("./product-tile"));

describe("ProductTile", () => {
  it("baut eine Karte als article mit Ueberschrift und kartenweitem Link", () => {
    const { ProductTile, ProductTileBody, ProductTileEyebrow, ProductTileMedia, ProductTileTitle, productTileLinkClasses } = mod;
    const html = renderToStaticMarkup(
      h(
        ProductTile,
        null,
        h(ProductTileMedia, { emptyLabel: "Kein Bild vorhanden" }),
        h(ProductTileBody, null, h(ProductTileEyebrow, null, "Marke"), h(ProductTileTitle, { as: "h2" }, h("a", { href: "/p/x", className: productTileLinkClasses }, "Produkt"))),
      ),
    );
    expect(html.startsWith("<article")).toBe(true);
    expect(html).toContain("<h2");
    expect(html).toContain("after:absolute");
    // Ohne Bild: Platzhalter mit zugaenglichem Text, Symbol dekorativ.
    expect(html).toContain('<span class="sr-only">Kein Bild vorhanden</span>');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it("zeigt vorhandene Bilder statt des Platzhalters und dimmt nicht lieferbare Karten", () => {
    const { ProductTile, ProductTileMedia } = mod;
    const html = renderToStaticMarkup(h(ProductTile, { muted: true }, h(ProductTileMedia, { emptyLabel: "leer" }, h("img", { src: "/a.jpg", alt: "A" }))));
    expect(html).toContain('<img src="/a.jpg" alt="A"/>');
    expect(html).not.toContain("leer");
    expect(html).toContain('data-muted=""');
    expect(html).toContain("group-data-[muted]/tile:opacity-60");
  });

  it("schaltet Bewegung bei prefers-reduced-motion ab", () => {
    const { ProductTile, productTileImageClasses } = mod;
    expect(productTileImageClasses).toContain("motion-reduce:transition-none");
    expect(renderToStaticMarkup(h(ProductTile, { framed: true }))).toContain("motion-reduce:hover:translate-y-0");
  });

  it("Ladezustand ist fuer Screenreader verborgen", () => {
    const { ProductTileSkeleton } = mod;
    expect(renderToStaticMarkup(h(ProductTileSkeleton, {}))).toMatch(/^<div aria-hidden="true"/);
  });
});
