import { describe, expect, it } from "vitest";
import { DEFAULT_NEXT_PATH, isAdminReferer, localePath, loginHref, safeNextPath } from "./next-path";

describe("safeNextPath (Open-Redirect-Schutz)", () => {
  it("laesst interne Shop-Pfade zu und entfernt das Sprachpraefix", () => {
    expect(safeNextPath("/account")).toBe("/account");
    expect(safeNextPath("/de/account/orders")).toBe("/account/orders");
    expect(safeNextPath("/account/orders?page=2")).toBe("/account/orders?page=2");
    expect(safeNextPath("/it/checkout")).toBe("/checkout");
    expect(safeNextPath("/product/sedia-di-legno")).toBe("/product/sedia-di-legno");
    expect(safeNextPath("/fr")).toBe("/");
  });

  it("verwirft den Fragmentteil", () => {
    expect(safeNextPath("/account#x")).toBe("/account");
  });

  it.each([
    ["absolute Adresse", "https://evil.example/account"],
    ["absolute Adresse ohne Schraegstriche", "https:evil.example"],
    ["protokollrelativ", "//evil.example"],
    ["protokollrelativ mit Pfad", "//evil.example/account"],
    ["Backslash-Variante", "/\\evil.example"],
    ["Backslash im Pfad", "/account\\..\\x"],
    ["kodierter doppelter Schraegstrich", "/%2F%2Fevil.example"],
    ["kodierter Schraegstrich nach Schraegstrich", "/%2Fevil.example"],
    ["kodierter Backslash", "/%5Cevil.example"],
    ["doppelter Schraegstrich im Pfad", "/account//evil.example"],
    ["Tabulator", "/\t/evil.example"],
    ["kodierter Tabulator", "/%09/evil.example"],
    ["Zeilenumbruch", "/account\n//evil.example"],
    ["Leerzeichen", "/ /evil.example"],
    ["javascript-Schema", "javascript:alert(1)"],
    ["data-Schema", "data:text/html,x"],
    ["ohne fuehrenden Schraegstrich", "account"],
    ["Zugangsdaten", "@evil.example"],
    ["Punkt-Segmente", "/account/../admin"],
    ["kodierte Punkt-Segmente", "/account/%2e%2e/admin"],
    ["ungueltige Kodierung", "/account/%E0%A4%A"],
    ["leer", ""],
  ])("faellt bei %s auf den Standard zurueck", (_label, value) => {
    expect(safeNextPath(value)).toBe(DEFAULT_NEXT_PATH);
  });

  it("leitet nie in Verwaltung, API oder zurueck auf die Anmeldeseiten", () => {
    const blocked = [
      "/admin",
      "/admin/orders",
      "/ADMIN/orders",
      "/api/auth/logout",
      "/de/api/x",
      "/login",
      "/de/login?next=/account",
      "/it/register",
      "/_next/data",
    ];
    for (const value of blocked) expect(safeNextPath(value), value).toBe(DEFAULT_NEXT_PATH);
    // Aehnliche Namen sind keine gesperrten Bereiche.
    expect(safeNextPath("/category/administration")).toBe("/category/administration");
    expect(safeNextPath("/administration")).toBe("/administration");
  });

  it("akzeptiert nur Zeichenketten sinnvoller Laenge und nutzt den uebergebenen Ersatzwert", () => {
    expect(safeNextPath(undefined)).toBe(DEFAULT_NEXT_PATH);
    expect(safeNextPath(null)).toBe(DEFAULT_NEXT_PATH);
    expect(safeNextPath(["/account"])).toBe(DEFAULT_NEXT_PATH);
    expect(safeNextPath(42)).toBe(DEFAULT_NEXT_PATH);
    expect(safeNextPath(`/${"a".repeat(600)}`)).toBe(DEFAULT_NEXT_PATH);
    expect(safeNextPath("https://evil.example", "/cart")).toBe("/cart");
  });

  it("liefert immer einen Pfad der eigenen Herkunft, auch mit fremden Adressen in der Query", () => {
    const inputs = ["/account", "//x", "/\\x", "https://x", "/de//x", "/%2f%2fx", "/a?b=//c", "/a?next=https://evil.example"];
    for (const input of inputs) {
      const result = safeNextPath(input);
      expect(result.startsWith("/"), input).toBe(true);
      expect(result.startsWith("//"), input).toBe(false);
      expect(new URL(result, "https://shop.example").origin, input).toBe("https://shop.example");
      // Mit Sprachpraefix (so wird weitergeleitet) bleibt es ebenfalls die eigene Herkunft.
      expect(new URL(localePath("de", result), "https://shop.example").origin, input).toBe("https://shop.example");
    }
  });
});

describe("Pfadhelfer", () => {
  it("setzt das Sprachpraefix", () => {
    expect(localePath("de", "/account")).toBe("/de/account");
    expect(localePath("it", "/")).toBe("/it");
    expect(localePath("it", "/?x=1")).toBe("/it?x=1");
  });

  it("baut die Anmeldeadresse mit geprueftem Ziel", () => {
    expect(loginHref("de", "/account/orders")).toBe("/de/login?next=%2Faccount%2Forders");
    expect(loginHref("de", "https://evil.example")).toBe("/de/login?next=%2Faccount");
    expect(loginHref("fr")).toBe("/fr/login?next=%2Faccount");
  });

  it("erkennt die Verwaltung nur ueber einen Referer der eigenen Herkunft", () => {
    const origin = "https://shop.example";
    expect(isAdminReferer("https://shop.example/admin", origin)).toBe(true);
    expect(isAdminReferer("https://shop.example/admin/orders?x=1", origin)).toBe(true);
    expect(isAdminReferer("https://shop.example/de/account", origin)).toBe(false);
    expect(isAdminReferer("https://shop.example/administration", origin)).toBe(false);
    expect(isAdminReferer("https://evil.example/admin", origin)).toBe(false);
    expect(isAdminReferer("kein-url", origin)).toBe(false);
    expect(isAdminReferer(null, origin)).toBe(false);
  });
});
