import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { FOOTER_SERVICE_LINKS } from "./footer";
import { badgeCount, discoverLinks, inlineCategoryCount, MAX_INLINE_NAV_ITEMS } from "./nav-links";

function messages(locale: string, ns: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(process.cwd(), "messages", locale, `${ns}.json`), "utf8")) as Record<string, unknown>;
}

describe("Entdecken-Links der Kopfzeile", () => {
  it("zeigt Bestseller und Angebote nur, wenn es sie gibt", () => {
    expect(discoverLinks({ bestsellers: false, offers: false })).toEqual([]);
    expect(discoverLinks({ bestsellers: true, offers: false })).toEqual([{ key: "bestsellers", href: SHOP_ROUTES.bestsellers }]);
    expect(discoverLinks({ bestsellers: false, offers: true })).toEqual([{ key: "offers", href: SHOP_ROUTES.offers }]);
    expect(discoverLinks({ bestsellers: true, offers: true }).map((l) => l.key)).toEqual(["bestsellers", "offers"]);
  });

  it("macht in der Kopfzeile Platz fuer die Entdecken-Links", () => {
    expect(inlineCategoryCount(10, 0)).toBe(MAX_INLINE_NAV_ITEMS);
    expect(inlineCategoryCount(10, 2)).toBe(MAX_INLINE_NAV_ITEMS - 2);
    expect(inlineCategoryCount(3, 2)).toBe(3);
    expect(inlineCategoryCount(0, 2)).toBe(0);
    expect(inlineCategoryCount(5, 99)).toBe(0);
  });

  it("kuerzt Zaehler ab 100", () => {
    expect(badgeCount(0)).toBe("0");
    expect(badgeCount(7)).toBe("7");
    expect(badgeCount(99)).toBe("99");
    expect(badgeCount(100)).toBe("99+");
  });
});

describe("Texte von Kopf- und Fusszeile", () => {
  it.each(SUPPORTED_LOCALES)("hat in %s alle Navigationstexte", (locale) => {
    const nav = messages(locale, "nav");
    for (const key of ["wishlist", "wishlistCount", "compare", "bestsellers", "offers"]) {
      expect(typeof nav[key], `${locale} nav.${key}`).toBe("string");
      expect((nav[key] as string).trim().length, `${locale} nav.${key}`).toBeGreaterThan(0);
    }
    expect(nav.wishlistCount).toMatch(/plural/);
  });

  it.each(SUPPORTED_LOCALES)("hat in %s einen Text fuer jeden Service-Link der Fusszeile", (locale) => {
    const footer = messages(locale, "footer");
    for (const link of FOOTER_SERVICE_LINKS) {
      expect(typeof footer[link.key], `${locale} footer.${link.key}`).toBe("string");
    }
  });

  it("verlinkt Kundenservice, Retoureninfo und Newsletter", () => {
    const hrefs = FOOTER_SERVICE_LINKS.map((link) => link.href);
    expect(hrefs).toContain("/support");
    expect(hrefs).toContain(SHOP_ROUTES.returnsInfo);
    expect(hrefs).toContain("/newsletter");
  });
});
