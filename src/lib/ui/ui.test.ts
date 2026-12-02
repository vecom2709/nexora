import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { labelStep, linePath, niceScale, pointX, scaleY } from "./chart";
import { cn } from "./cn";
import { contrastRatio, parseHex } from "./contrast";
import { buildCsp, createNonce } from "./csp";
import { adminErrorMessage, errorMessageKey, KNOWN_ERROR_CODES } from "./errors";
import { pageCountOf, paginationRange } from "./pagination";
import { ADMIN_ROUTES, robotsDisallowedPaths, SHOP_ROUTES } from "./routes";
import { shopOrderStatusKey, STATUS_META, statusMeta } from "./status";
import { DEFAULT_THEME, nextTheme, themeAttribute } from "./theme";
import { ADMIN_NAV_SECTIONS, isActiveAdminPath } from "@/components/admin/shell/nav-items";

describe("cn", () => {
  it("fuehrt Klassen zusammen und laesst die spaetere Tailwind-Klasse gewinnen", () => {
    expect(cn("px-2 py-1", false, undefined, "px-4")).toBe("py-1 px-4");
    expect(cn("text-muted-foreground", "text-danger")).toBe("text-danger");
    expect(cn("h-11", { "h-9": true })).toBe("h-9");
  });
});

describe("Content-Security-Policy", () => {
  it("erzeugt je Aufruf eine neue, ausreichend lange Nonce", () => {
    const a = createNonce();
    const b = createNonce();
    expect(a).not.toBe(b);
    expect(atob(a)).toHaveLength(16);
  });

  it("enthaelt in Produktion alle geforderten Direktiven und kein unsafe-eval", () => {
    const csp = buildCsp("abc123==");
    const directives = csp.split("; ");
    expect(directives).toContain("script-src 'self' 'nonce-abc123==' 'strict-dynamic'");
    expect(directives).toContain("style-src 'self' 'unsafe-inline'");
    expect(directives).toContain("img-src 'self' https: data:");
    expect(directives).toContain("connect-src 'self'");
    expect(directives).toContain("frame-ancestors 'none'");
    expect(directives).toContain("form-action 'self' https://checkout.stripe.com");
    expect(directives).toContain("base-uri 'self'");
    expect(directives).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
    // Skripte duerfen nie pauschal inline erlaubt sein.
    expect(directives.find((d) => d.startsWith("script-src"))).not.toContain("unsafe-inline");
  });

  it("erlaubt unsafe-eval und WebSockets nur in der Entwicklung", () => {
    const csp = buildCsp("abc", { dev: true });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("connect-src 'self' ws: wss:");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("weist Nonces mit Zeichen zurueck, die die Policy aufbrechen koennten", () => {
    expect(() => buildCsp("abc'; script-src *")).toThrow();
    expect(() => buildCsp("")).toThrow();
  });
});

describe("paginationRange", () => {
  it("zeigt wenige Seiten vollstaendig", () => {
    expect(paginationRange(1, 1)).toEqual([1]);
    expect(paginationRange(2, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it("kuerzt lange Bereiche mit Auslassungen", () => {
    expect(paginationRange(1, 20)).toEqual([1, 2, "ellipsis", 20]);
    expect(paginationRange(10, 20)).toEqual([1, "ellipsis", 9, 10, 11, "ellipsis", 20]);
    expect(paginationRange(20, 20)).toEqual([1, "ellipsis", 19, 20]);
  });

  it("fuellt eine Luecke von genau einer Seite mit der Zahl statt einer Auslassung", () => {
    expect(paginationRange(4, 20)).toEqual([1, 2, 3, 4, 5, "ellipsis", 20]);
    expect(paginationRange(17, 20)).toEqual([1, "ellipsis", 16, 17, 18, 19, 20]);
  });

  it("begrenzt ungueltige Eingaben", () => {
    expect(paginationRange(99, 3)).toEqual([1, 2, 3]);
    expect(paginationRange(-5, 3)).toEqual([1, 2, 3]);
    expect(paginationRange(1, 0)).toEqual([1]);
  });

  it("berechnet die Seitenzahl", () => {
    expect(pageCountOf(0, 20)).toBe(1);
    expect(pageCountOf(20, 20)).toBe(1);
    expect(pageCountOf(21, 20)).toBe(2);
    expect(pageCountOf(10, 0)).toBe(1);
  });
});

describe("Diagramm-Geometrie", () => {
  it("waehlt runde Achsenschritte und schliesst die Null ein", () => {
    expect(niceScale(120, 870)).toEqual({ min: 0, max: 1000, ticks: [0, 200, 400, 600, 800, 1000] });
    expect(niceScale(0, 0)).toEqual({ min: 0, max: 1, ticks: [0, 1] });
    const mixed = niceScale(-340, 910);
    expect(mixed.min).toBeLessThanOrEqual(-340);
    expect(mixed.max).toBeGreaterThanOrEqual(910);
    expect(mixed.ticks).toContain(0);
  });

  it("bildet Werte auf Koordinaten ab", () => {
    const scale = niceScale(0, 100);
    expect(scaleY(0, scale, 10, 200)).toBe(210);
    expect(scaleY(scale.max, scale, 10, 200)).toBe(10);
    expect(pointX(0, 5, 50, 400)).toBe(50);
    expect(pointX(4, 5, 50, 400)).toBe(450);
    expect(pointX(0, 1, 50, 400)).toBe(250);
    expect(linePath([{ x: 0, y: 1.234 }, { x: 10, y: 5 }])).toBe("M0 1.23 L10 5");
  });

  it("duennt Achsenbeschriftungen aus", () => {
    expect(labelStep(6, 8)).toBe(1);
    expect(labelStep(30, 8)).toBe(4);
  });
});

describe("Status", () => {
  it("kennt alle Status der Enums aus dem Datenbankschema", async () => {
    const schema = await import("@/db/schema");
    const enums = {
      order: schema.orderStatus,
      purchaseOrder: schema.purchaseOrderStatus,
      job: schema.jobStatus,
      payment: schema.paymentStatus,
      refund: schema.refundStatus,
      sdi: schema.sdiStatus,
      product: schema.productStatus,
      sync: schema.syncStatus,
      email: schema.emailStatus,
      gdpr: schema.gdprRequestStatus,
    } as const;
    for (const [kind, pgEnum] of Object.entries(enums)) {
      expect(Object.keys(STATUS_META[kind as keyof typeof enums]).sort(), kind).toEqual([...pgEnum.enumValues].sort());
    }
  });

  it("zeigt unbekannte Werte neutral mit dem Rohwert", () => {
    expect(statusMeta("order", "paid")).toEqual({ label: "Bezahlt", tone: "info" });
    expect(statusMeta("order", "something_new")).toEqual({ label: "something_new", tone: "neutral" });
  });

  it("liefert Shop-Schluessel nur fuer bekannte Bestellstatus", () => {
    expect(shopOrderStatusKey("shipped")).toBe("status.order.shipped");
    expect(shopOrderStatusKey("nope")).toBeNull();
  });
});

describe("Fehlercodes", () => {
  it("bildet bekannte Codes auf Schluessel und unbekannte auf den Fallback ab", () => {
    expect(errorMessageKey("out_of_stock")).toBe("codes.out_of_stock");
    expect(errorMessageKey("totally_unknown")).toBe("fallback");
  });

  it("liefert deutsche Meldungen fuer die Verwaltung", () => {
    expect(adminErrorMessage("forbidden")).toBe("Sie haben keine Berechtigung für diese Aktion.");
    // Unbekannter Code: interne Meldung, wenn vorhanden - sonst der allgemeine Text.
    expect(adminErrorMessage("supplier_feed_invalid", "Feed-Spalte 'sku' fehlt")).toBe("Feed-Spalte 'sku' fehlt");
    expect(adminErrorMessage("supplier_feed_invalid")).toContain("unerwarteter Fehler");
    expect(new Set(KNOWN_ERROR_CODES).size).toBe(KNOWN_ERROR_CODES.length);
  });
});

describe("Darstellung", () => {
  it("akzeptiert nur gueltige Cookie-Werte; Standard ist die dunkle Markendarstellung", () => {
    expect(themeAttribute("dark")).toBe("dark");
    expect(themeAttribute("light")).toBe("light");
    expect(themeAttribute("system")).toBe("system");
    expect(themeAttribute("pink")).toBe("dark");
    expect(themeAttribute('dark" onload="x')).toBe("dark");
    expect(themeAttribute(undefined)).toBe("dark");
    expect(DEFAULT_THEME).toBe("dark");
  });

  it("schaltet Dunkel -> Hell -> System -> Dunkel", () => {
    expect(nextTheme("dark")).toBe("light");
    expect(nextTheme("light")).toBe("system");
    expect(nextTheme("system")).toBe("dark");
  });
});

describe("Pfade", () => {
  it("kodiert Slugs", () => {
    expect(SHOP_ROUTES.product("caffè latte")).toBe("/product/caff%C3%A8%20latte");
    expect(SHOP_ROUTES.category("a/b")).toBe("/category/a%2Fb");
  });

  it("sperrt Verwaltung, API und persoenliche Bereiche in jeder Sprache fuer Suchmaschinen", () => {
    const paths = robotsDisallowedPaths();
    expect(paths).toContain("/admin");
    expect(paths).toContain("/api/");
    for (const locale of SUPPORTED_LOCALES) {
      expect(paths).toContain(`/${locale}/checkout`);
      expect(paths).toContain(`/${locale}/account`);
    }
  });

  it("markiert den aktiven Bereich der Verwaltung", () => {
    expect(isActiveAdminPath("/admin", ADMIN_ROUTES.dashboard)).toBe(true);
    expect(isActiveAdminPath("/admin/orders", ADMIN_ROUTES.dashboard)).toBe(false);
    expect(isActiveAdminPath("/admin/orders/123", ADMIN_ROUTES.orders)).toBe(true);
    expect(isActiveAdminPath("/admin/orders/", ADMIN_ROUTES.orders)).toBe(true);
    // "/admin/purchase-orders" darf "Bestellungen" nicht aktivieren und umgekehrt.
    expect(isActiveAdminPath("/admin/purchase-orders", ADMIN_ROUTES.orders)).toBe(false);
  });

  it("fuehrt jeden Navigationspunkt genau einmal und alle geforderten Bereiche", () => {
    const items = ADMIN_NAV_SECTIONS.flatMap((section) => section.items);
    expect(new Set(items.map((item) => item.href)).size).toBe(items.length);
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
    // Jeder Bereich aus ADMIN_ROUTES (ausser Anmeldung/Abmeldung) steht genau einmal in der Navigation.
    const keys = items.map((item) => item.key as string);
    for (const [key, href] of Object.entries(ADMIN_ROUTES)) {
      if (key === "login" || key === "logout") continue;
      expect(keys, key).toContain(key);
      expect(items.find((item) => item.key === key)?.href, key).toBe(href);
    }
  });

  it("sperrt Ticketansicht und Retourenformular, aber nicht die oeffentliche Retouren-Info", () => {
    const paths = robotsDisallowedPaths();
    for (const locale of SUPPORTED_LOCALES) {
      expect(paths).toContain(`/${locale}/support/ticket`);
      expect(paths).toContain(`/${locale}/returns$`);
      expect(paths).toContain(`/${locale}/returns?`);
      // robots.txt vergleicht Praefixe: kein Eintrag darf "/returns-info" erfassen ("$" verankert das Ende).
      const info = `/${locale}${SHOP_ROUTES.returnsInfo}`;
      for (const rule of paths) if (!rule.endsWith("$")) expect(info.startsWith(rule), rule).toBe(false);
    }
  });
});

describe("Kontrastberechnung", () => {
  it("rechnet nach WCAG", () => {
    expect(parseHex("#fff")).toEqual([255, 255, 255]);
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(() => parseHex("red")).toThrow();
  });
});

describe("Fehlercodes der Fachmodule", () => {
  it("bevorzugt bei Modul-Codes die konkrete interne Meldung und kennt sonst die Uebersetzung", () => {
    expect(adminErrorMessage("purchase_order_not_found")).toBe("Die Lieferantenbestellung wurde nicht gefunden.");
    expect(adminErrorMessage("validation_failed", "Hoechstgewicht liegt unter dem Mindestgewicht")).toBe("Hoechstgewicht liegt unter dem Mindestgewicht");
    expect(adminErrorMessage("validation_failed", "validation_failed")).toBe("Bitte prüfen Sie Ihre Eingaben.");
    expect(errorMessageKey("checkout_already_completed")).toBe("codes.checkout_already_completed");
  });
});
