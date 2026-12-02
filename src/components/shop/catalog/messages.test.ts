import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { loadNamespaces, type MessageTree } from "@/i18n/namespaces";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "@/lib/countries";
import { SORT_VALUES } from "./listing";

/** Namensraeume, die der Katalog-Bereich vollstaendig liefert. */
const OWN = ["home", "product", "catalog", "wishlist", "reviews"] as const;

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

/** Namen der Rich-Text-Tags ("<link>…</link>"). */
function tags(message: string): string[] {
  return [...new Set([...message.matchAll(/<([A-Za-z][A-Za-z0-9]*)>/g)].map((match) => match[1] ?? ""))].sort();
}

const NUMERIC = new Set(["count", "days", "page", "index", "total", "min", "max", "quantity"]);

describe.each(OWN)("Namensraum %s", (namespace) => {
  it("hat in allen Sprachen dieselben Schluessel, keine leeren Texte, dieselben Platzhalter und Tags", async () => {
    const reference = flatten((await loadNamespaces(DEFAULT_LOCALE))[namespace]);
    expect(Object.keys(reference).length).toBeGreaterThan(10);
    for (const locale of SUPPORTED_LOCALES) {
      const own = flatten((await loadNamespaces(locale))[namespace]);
      expect(Object.keys(own).sort(), `${locale}/${namespace}`).toEqual(Object.keys(reference).sort());
      for (const [key, text] of Object.entries(own)) {
        expect(text.trim().length, `${locale}/${namespace}:${key}`).toBeGreaterThan(0);
        expect(placeholders(text), `${locale}/${namespace}:${key}`).toEqual(placeholders(reference[key] ?? ""));
        expect(tags(text), `${locale}/${namespace}:${key}`).toEqual(tags(reference[key] ?? ""));
      }
    }
  });

  it("enthaelt nur gueltige ICU-Texte, die sich in jeder Sprache formatieren lassen", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const messages = await loadNamespaces(locale);
      const errors: string[] = [];
      // Die Schluessel werden hier dynamisch durchlaufen; die strenge Schluesseltypisierung von next-intl entfaellt dafuer.
      const t = createTranslator({
        locale,
        messages: messages as unknown as Record<string, MessageTree>,
        namespace,
        onError: (error) => errors.push(error.message),
      }) as unknown as { markup: (key: string, values: Record<string, string | number | ((chunks: string) => string)>) => string };
      for (const [key, text] of Object.entries(flatten(messages[namespace]))) {
        const values: Record<string, string | number | ((chunks: string) => string)> = {};
        for (const name of placeholders(text)) values[name] = NUMERIC.has(name) ? 2 : "Beispiel";
        for (const tag of tags(text)) values[tag] = (chunks) => `[${chunks}]`;
        const formatted = t.markup(key, values);
        expect(errors, `${locale}/${namespace}:${key}`).toEqual([]);
        expect(formatted, `${locale}/${namespace}:${key}`).not.toMatch(/[{}]|<\/?[a-z]+>/);
      }
    }
  });

  it("uebersetzt tatsaechlich (die Sprachen sind keine Kopien voneinander)", async () => {
    const reference = flatten((await loadNamespaces(DEFAULT_LOCALE))[namespace]);
    for (const locale of SUPPORTED_LOCALES.filter((entry) => entry !== DEFAULT_LOCALE)) {
      const own = flatten((await loadNamespaces(locale))[namespace]);
      const keys = Object.keys(reference);
      const identical = keys.filter((key) => own[key] === reference[key]).length;
      expect(identical / keys.length, `${locale}/${namespace}`).toBeLessThan(0.2);
    }
  });
});

describe("Verwendete Schluessel", () => {
  /** Alle woertlich im Katalog-Code verwendeten Schluessel je Uebersetzer-Variable. */
  function usedKeys(): { namespace: string; key: string; file: string }[] {
    const root = process.cwd();
    const files = [
      ...readdirSync(path.join(root, "src/components/shop/catalog"))
        .filter((file) => file.endsWith(".tsx"))
        .map((file) => `src/components/shop/catalog/${file}`),
      ...readdirSync(path.join(root, "src/components/shop/product"))
        .filter((file) => file.endsWith(".tsx"))
        .map((file) => `src/components/shop/product/${file}`),
      "src/app/[locale]/page.tsx",
      "src/app/[locale]/category/[slug]/page.tsx",
      "src/app/[locale]/product/[slug]/page.tsx",
      "src/app/[locale]/product/[slug]/review/page.tsx",
      "src/app/[locale]/search/page.tsx",
      "src/app/[locale]/wishlist/page.tsx",
      "src/app/[locale]/compare/page.tsx",
      "src/app/[locale]/bestsellers/page.tsx",
      "src/app/[locale]/offers/page.tsx",
      "src/app/[locale]/returns-info/page.tsx",
    ];
    const found: { namespace: string; key: string; file: string }[] = [];
    for (const file of files) {
      const source = readFileSync(path.join(root, file), "utf8");
      // Zuordnung Variable -> Namensraum: const t = useTranslations("product") bzw. getTranslations({ locale, namespace: "product" })
      const variables = new Map<string, string>();
      for (const match of source.matchAll(/const (\w+) = useTranslations\("(\w+)"\)/g)) variables.set(match[1] ?? "", match[2] ?? "");
      for (const match of source.matchAll(/getTranslations\(\{ locale, namespace: "(\w+)" \}\)/g)) {
        // Jeder Aufruf muss einen Namensraum nennen, den dieser Abgleich kennt.
        expect(["home", "product", "catalog", "wishlist", "reviews", "common", "nav"], file).toContain(match[1]);
      }
      const destructured = /const \[([\w,\s]+)\] = await Promise\.all\(\[([\s\S]*?)\]\);/.exec(source);
      if (destructured) {
        const names = (destructured[1] ?? "").split(",").map((name) => name.trim());
        const entries = (destructured[2] ?? "").split(/,\n/).map((entry) => /getTranslations\(\{ locale, namespace: "(\w+)" \}\)/.exec(entry)?.[1]);
        names.forEach((name, index) => {
          const namespace = entries[index];
          if (namespace) variables.set(name, namespace);
        });
      }
      for (const match of source.matchAll(/const (\w+) = await getTranslations\(\{ locale, namespace: "(\w+)" \}\)/g)) variables.set(match[1] ?? "", match[2] ?? "");
      for (const [variable, namespace] of variables) {
        const pattern = new RegExp(`\\b${variable}(?:\\.rich|\\.markup)?\\(\\s*"([A-Za-z0-9_.]+)"`, "g");
        for (const match of source.matchAll(pattern)) found.push({ namespace, key: match[1] ?? "", file });
      }
    }
    return found;
  }

  it("findet die Schluessel aus dem Code in den Nachrichten aller Sprachen", async () => {
    const used = usedKeys();
    // Der Abgleich muss tatsaechlich etwas pruefen - auch die Texte der Seiten (Variablen aus Promise.all).
    expect(used.filter((entry) => entry.namespace === "product").length).toBeGreaterThan(25);
    expect(used.filter((entry) => entry.namespace === "home").length).toBeGreaterThan(15);
    expect(used.some((entry) => entry.file.endsWith("search/page.tsx") && entry.key === "search.empty.title")).toBe(true);
    expect(used.filter((entry) => entry.namespace === "catalog").length).toBeGreaterThan(40);
    expect(used.filter((entry) => entry.namespace === "reviews").length).toBeGreaterThan(20);
    expect(used.filter((entry) => entry.namespace === "wishlist").length).toBeGreaterThan(8);
    for (const locale of SUPPORTED_LOCALES) {
      const messages = await loadNamespaces(locale);
      for (const { namespace, key, file } of used) {
        const tree = messages[namespace as keyof typeof messages];
        expect(tree, `${file}: Namensraum ${namespace}`).toBeDefined();
        expect(flatten(tree), `${locale}/${namespace}:${key} (${file})`).toHaveProperty([key]);
      }
    }
  });

  it("hat fuer jede Sortierung, jeden Preishinweis und jeden Bestandshinweis einen Text", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const messages = await loadNamespaces(locale);
      const product = flatten(messages.product);
      const common = flatten(messages.common);
      for (const sort of SORT_VALUES) expect(product, `${locale}: ${sort}`).toHaveProperty([`listing.sort.${sort}`]);
      for (const hint of ["inclVat", "exclVat", "finalPrice", "atCheckout"]) expect(product, `${locale}: ${hint}`).toHaveProperty([`tax.${hint}`]);
      for (const state of ["inStock", "low", "backorder", "outOfStock"]) expect(common, `${locale}: ${state}`).toHaveProperty([`status.stock.${state}`]);
    }
  });

  it("nennt im neutralen Preishinweis (forfettario) in keiner Sprache die Mehrwertsteuer", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const product = flatten((await loadNamespaces(locale)).product);
      for (const key of ["tax.finalPrice", "tax.atCheckout"]) {
        expect(product[key], `${locale}:${key}`).not.toMatch(/MwSt|Mehrwertsteuer|Umsatzsteuer|\bIVA\b|\bVAT\b|\bTVA\b/i);
      }
    }
  });
});
