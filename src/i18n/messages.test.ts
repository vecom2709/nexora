import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { KNOWN_ERROR_CODES } from "@/lib/ui/errors";
import { SHOP_ORDER_STATUSES } from "@/lib/ui/status";
import { localeAlternates, localeFromPathname, localizedPath, pickLocale, stripLocale } from "./alternates";
import { loadMessages, mergeMessages, messageAt } from "./messages";
import { loadNamespaces, NAMESPACES, type MessageTree } from "./namespaces";
import { LOCALE_NAMES, routing } from "./routing";

/** Namensraeume, die dieser Bereich vollstaendig liefert; die uebrigen fuellen die Seiten-Bereiche. */
const COMPLETE = ["common", "nav", "footer", "errors"] as const;

function flatten(tree: MessageTree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out[full] = value;
    else Object.assign(out, flatten(value, full));
  }
  return out;
}

/** Namen der ICU-Platzhalter auf oberster Ebene, z. B. "{count, plural, ...}" -> count. */
function placeholders(message: string): string[] {
  const names = new Set<string>();
  let depth = 0;
  for (let i = 0; i < message.length; i++) {
    const char = message[i];
    if (char === "{") {
      if (depth === 0) {
        const name = /^\s*([A-Za-z0-9_]+)/.exec(message.slice(i + 1))?.[1];
        if (name) names.add(name);
      }
      depth++;
    } else if (char === "}") depth--;
  }
  return [...names].sort();
}

describe("Routing", () => {
  it("nutzt die Sprachen aus lib/countries mit Italienisch als Standard und immer mit Praefix", () => {
    expect(routing.locales).toEqual(SUPPORTED_LOCALES);
    expect(routing.defaultLocale).toBe("it");
    expect(routing.localePrefix).toBe("always");
    expect(Object.keys(LOCALE_NAMES).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  });
});

describe("Nachrichten", () => {
  it("hat je Sprache und Namensraum eine JSON-Datei", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const namespace of NAMESPACES) {
        const file = path.join(process.cwd(), "messages", locale, `${namespace}.json`);
        expect(existsSync(file), file).toBe(true);
        expect(() => JSON.parse(readFileSync(file, "utf8")), file).not.toThrow();
      }
    }
  });

  it("laedt alle Namensraeume jeder Sprache", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const messages = await loadNamespaces(locale);
      expect(Object.keys(messages).sort()).toEqual([...NAMESPACES].sort());
    }
  });

  describe.each(COMPLETE)("Namensraum %s", (namespace) => {
    it("hat in allen Sprachen dieselben Schluessel, keine leeren Texte und dieselben Platzhalter", async () => {
      const reference = flatten((await loadNamespaces(DEFAULT_LOCALE))[namespace]);
      expect(Object.keys(reference).length).toBeGreaterThan(0);
      for (const locale of SUPPORTED_LOCALES) {
        const own = flatten((await loadNamespaces(locale))[namespace]);
        expect(Object.keys(own).sort(), `${locale}/${namespace}`).toEqual(Object.keys(reference).sort());
        for (const [key, text] of Object.entries(own)) {
          expect(text.trim().length, `${locale}/${namespace}:${key}`).toBeGreaterThan(0);
          expect(placeholders(text), `${locale}/${namespace}:${key}`).toEqual(placeholders(reference[key] ?? ""));
        }
      }
    });
  });

  it("uebersetzt jeden bekannten Fehlercode und jeden Bestellstatus in jeder Sprache", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const messages = await loadNamespaces(locale);
      const errors = flatten(messages.errors);
      for (const code of KNOWN_ERROR_CODES) expect(errors[`codes.${code}`], `${locale}: ${code}`).toBeTruthy();
      expect(errors.fallback, `${locale}: fallback`).toBeTruthy();
      // Jeder Schluessel unter "codes" muss auch als bekannter Code gefuehrt sein - sonst wird er nie angezeigt.
      const translated = Object.keys(errors).filter((key) => key.startsWith("codes.")).map((key) => key.slice("codes.".length));
      expect(translated.sort()).toEqual([...KNOWN_ERROR_CODES].sort());

      const common = flatten(messages.common);
      for (const status of SHOP_ORDER_STATUSES) expect(common[`status.order.${status}`], `${locale}: ${status}`).toBeTruthy();
    }
  });

  it("uebersetzt wirklich: die Fehlertexte unterscheiden sich zwischen den Sprachen", async () => {
    const texts = await Promise.all(
      SUPPORTED_LOCALES.map(async (locale) => messageAt((await loadNamespaces(locale)).errors, "codes.out_of_stock")),
    );
    expect(new Set(texts).size).toBe(SUPPORTED_LOCALES.length);
  });

  it("fuellt fehlende Schluessel aus der Standardsprache auf", async () => {
    const merged = mergeMessages({ a: "it-a", nested: { x: "it-x", y: "it-y" } }, { nested: { x: "de-x" }, extra: "de-extra" });
    expect(merged).toEqual({ a: "it-a", nested: { x: "de-x", y: "it-y" }, extra: "de-extra" });

    const de = await loadMessages("de");
    expect(messageAt(de.errors, "codes.forbidden")).toBe("Sie haben keine Berechtigung für diese Aktion.");
    expect(messageAt(de.errors, "codes.nicht_vorhanden")).toBe("codes.nicht_vorhanden");
  });
});

describe("Alternates und Spracherkennung", () => {
  it("entfernt und setzt Sprachpraefixe", () => {
    expect(stripLocale("/de/product/x")).toBe("/product/x");
    expect(stripLocale("/de")).toBe("/");
    expect(stripLocale("/product/x")).toBe("/product/x");
    // "/design" beginnt mit "de", ist aber keine Sprache.
    expect(stripLocale("/design")).toBe("/design");
    expect(localizedPath("/de/cart", "fr")).toBe("/fr/cart");
    expect(localizedPath("/", "es")).toBe("/es");
    expect(localeFromPathname("/en/x")).toBe("en");
    expect(localeFromPathname("/admin")).toBeNull();
  });

  it("erzeugt hreflang-Verweise fuer alle Sprachen plus x-default", () => {
    const alternates = localeAlternates("/de/product/sedia", "de");
    expect(alternates.canonical).toBe("/de/product/sedia");
    expect(alternates.languages).toEqual({
      it: "/it/product/sedia",
      de: "/de/product/sedia",
      en: "/en/product/sedia",
      fr: "/fr/product/sedia",
      es: "/es/product/sedia",
      "x-default": "/it/product/sedia",
    });
  });

  it("waehlt die beste unterstuetzte Sprache aus Accept-Language", () => {
    const cases: [string | null, Locale][] = [
      ["de-AT,de;q=0.9,en;q=0.8", "de"],
      ["pt-BR,pt;q=0.9,fr;q=0.7,en;q=0.8", "en"],
      ["nl,ja;q=0.5", "it"],
      ["en;q=0,es;q=0.3", "es"],
      ["", "it"],
      [null, "it"],
    ];
    for (const [header, expected] of cases) expect(pickLocale(header), String(header)).toBe(expected);
  });
});
