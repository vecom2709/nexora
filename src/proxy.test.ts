import { NextRequest } from "next/server";
import { beforeAll, describe as describeBase, expect, it } from "vitest";
import { installTsxLoader } from "@/lib/ui/test-loader";

/**
 * Matcher des Proxys. Geprueft wird nicht der rohe String, sondern der regulaere Ausdruck, den Next selbst
 * daraus baut (getMiddlewareMatchers): Next entfernt dabei Backslash-Escapes und haengt die Transport-Suffixe
 * (.rsc, .json) an, ein naiver RegExp-Test auf den String wuerde das uebersehen.
 *
 * next-intl importiert "next/server" ohne Dateiendung; der Test-Loader ergaenzt sie (siehe src/i18n/proxy.test.ts).
 */
const canLoad = installTsxLoader();
const describe = canLoad ? describeBase : describeBase.skip;

type ProxyModule = typeof import("@/proxy");
type MatcherCompiler = (matchers: string[], nextConfig: Record<string, unknown>) => { regexp: string }[];

let proxy: ProxyModule["default"];
let compiled: RegExp;

beforeAll(async () => {
  if (!canLoad) return;
  const loaded = await import("@/proxy");
  proxy = loaded.default;
  // Interne Build-Hilfe von Next ohne oeffentliche Typen; nur die eine Funktion wird gebraucht.
  const analysis = (await import("next/dist/build/analysis/get-page-static-info.js")) as unknown as { getMiddlewareMatchers: MatcherCompiler };
  const [matcher] = analysis.getMiddlewareMatchers(loaded.config.matcher, {});
  if (!matcher) throw new Error("Next hat keinen Matcher erzeugt.");
  compiled = new RegExp(matcher.regexp);
});

function request(pathname: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(pathname, "https://shop.example"), { headers });
}

describe("proxy-Matcher (wie von Next uebersetzt)", () => {
  it("erfasst Seiten, Verwaltung und API, auch mit Punkten im Pfad", () => {
    for (const pathname of [
      "/",
      "/de/cart",
      "/de/cart.rsc",
      "/de/cart.segments/page.segment.rsc",
      "/de/product/serie-1.5",
      "/de/product/roadmap",
      "/de/product/pro-css",
      "/it/account/orders/O-2026.000001",
      "/admin",
      "/admin/users/maria.rossi@example.com",
      "/api/health",
      "/api/stripe/webhook",
      "/faviconXico",
    ]) {
      expect(compiled.test(pathname), pathname).toBe(true);
    }
  });

  it("nimmt Next-Interna, robots/sitemap/favicon und Dateien mit Endung am Pfadende aus", () => {
    for (const pathname of [
      "/_next/static/chunks/main.js",
      "/_next/image",
      "/_vercel/insights/script.js",
      "/favicon.ico",
      "/favicon.svg",
      "/robots.txt",
      "/sitemap.xml",
      "/fonts/inter.woff2",
      "/fonts/inter.woff",
      "/images/hero.png",
      "/images/hero.webp",
      "/assets/app.css",
      "/assets/app.js.map",
    ]) {
      expect(compiled.test(pathname), pathname).toBe(false);
    }
  });
});

describe("proxy auf Pfaden mit Punkt", () => {
  it("setzt CSP und Sprache fuer Shop-Pfade mit Punkt im Slug", () => {
    const withLocale = proxy(request("/de/product/serie-1.5"));
    expect(withLocale.headers.get("location")).toBeNull();
    expect(withLocale.headers.get("content-security-policy")).toContain("'nonce-");
    expect(withLocale.headers.get("x-middleware-request-x-shop-pathname")).toBe("/de/product/serie-1.5");

    const withoutLocale = proxy(request("/product/serie-1.5"));
    expect(new URL(withoutLocale.headers.get("location") ?? "").pathname).toBe("/it/product/serie-1.5");
  });

  it("schuetzt Verwaltungsseiten mit Punkt im Pfad", () => {
    const response = proxy(request("/admin/users/maria.rossi@example.com"));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });
});
