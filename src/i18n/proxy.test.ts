import { NextRequest } from "next/server";
import { beforeAll, describe as describeBase, expect, it } from "vitest";
import { installTsxLoader } from "@/lib/ui/test-loader";

/**
 * next-intl importiert "next/server" ohne Dateiendung; Node loest das ausserhalb des Next-Bundlers nicht auf.
 * Der Test-Loader ergaenzt nur die Endung - getestet wird das echte next-intl-Routing, kein Mock.
 */
const canLoad = installTsxLoader();
const describe = canLoad ? describeBase : describeBase.skip;

type ProxyModule = typeof import("@/proxy");
let proxy: ProxyModule["default"];
let config: ProxyModule["config"];

beforeAll(async () => {
  if (!canLoad) return;
  const loaded = await import("@/proxy");
  proxy = loaded.default;
  config = loaded.config;
});

function request(pathname: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(pathname, "https://shop.example"), { headers });
}

/** Anfrageheader, die der Proxy an die Seite weiterreicht (Next kodiert sie als x-middleware-request-*). */
function forwarded(response: Response, name: string): string | null {
  return response.headers.get(`x-middleware-request-${name}`);
}

describe("proxy", () => {
  it("leitet Pfade ohne Sprache auf die Standardsprache Italienisch um", () => {
    const response = proxy(request("/"));
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location") ?? "").pathname).toBe("/it");
  });

  it("erkennt die Sprache aus Accept-Language und behaelt Pfad und Suchparameter", () => {
    const response = proxy(request("/search?q=sedia", { "accept-language": "fr-FR,fr;q=0.9,en;q=0.5" }));
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/fr/search");
    expect(location.search).toBe("?q=sedia");
  });

  it("laesst Seiten mit Sprachpraefix durch und setzt eine CSP mit frischer Nonce", () => {
    const first = proxy(request("/de/cart"));
    const second = proxy(request("/de/cart"));
    expect(first.headers.get("location")).toBeNull();

    const csp = first.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'self' https://checkout.stripe.com");

    // Dieselbe Policy geht als Anfrageheader an Next, damit die Nonce auf den Skripten landet.
    expect(forwarded(first, "content-security-policy")).toBe(csp);
    expect(forwarded(first, "x-nonce")).toBe(nonce);
    expect(forwarded(first, "x-shop-pathname")).toBe("/de/cart");

    const otherNonce = /'nonce-([^']+)'/.exec(second.headers.get("content-security-policy") ?? "")?.[1];
    expect(otherNonce).not.toBe(nonce);
  });

  it("behandelt die Verwaltung ohne Sprach-Routing, ohne Indexierung und ohne Cache", () => {
    for (const pathname of ["/admin", "/admin/orders/123"]) {
      const response = proxy(request(pathname, { "accept-language": "fr" }));
      expect(response.headers.get("location"), pathname).toBeNull();
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("content-security-policy")).toContain("'nonce-");
      expect(forwarded(response, "x-shop-pathname")).toBe(pathname);
    }
  });

  it("laesst die API ohne Sprach-Routing und ohne Verwaltungsheader durch", () => {
    const response = proxy(request("/api/stripe/webhook"));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-robots-tag")).toBeNull();
    expect(response.headers.get("cache-control")).toBeNull();
  });

  it("verwechselt aehnliche Pfade nicht mit Verwaltung oder API", () => {
    // "/administrator" und "/apiary" sind Shop-Pfade und bekommen eine Sprache.
    expect(new URL(proxy(request("/administrator")).headers.get("location") ?? "").pathname).toBe("/it/administrator");
    expect(new URL(proxy(request("/apiary")).headers.get("location") ?? "").pathname).toBe("/it/apiary");
    expect(proxy(request("/administrator")).headers.get("x-robots-tag")).toBeNull();
  });

  it("nimmt statische Dateien und Next-Interna vom Proxy aus", () => {
    const pattern = new RegExp(`^${config.matcher[0]}$`);
    expect(pattern.test("/de/cart")).toBe(true);
    expect(pattern.test("/admin")).toBe(true);
    expect(pattern.test("/favicon.svg")).toBe(false);
    expect(pattern.test("/_next/static/chunks/main.js")).toBe(false);
    expect(pattern.test("/_next/image")).toBe(false);
  });
});
