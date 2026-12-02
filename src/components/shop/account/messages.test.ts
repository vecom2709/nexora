import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "@/lib/countries";
import { VALIDATION_KEYS } from "./validation-keys";

type Tree = { [key: string]: string | Tree };

const NAMESPACES = ["account", "auth"] as const;
const ROOT = process.cwd();

function load(locale: string, namespace: string): Tree {
  return JSON.parse(readFileSync(path.join(ROOT, "messages", locale, `${namespace}.json`), "utf8")) as Tree;
}

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out[full] = value;
    else Object.assign(out, flatten(value, full));
  }
  return out;
}

/** Namen der ICU-Platzhalter auf oberster Ebene. */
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

/** Namen der Rich-Text-Tags (<link>...</link>). */
function tags(message: string): string[] {
  return [...new Set([...message.matchAll(/<([a-zA-Z]+)>/g)].map((match) => match[1] ?? ""))].sort();
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(entry) && !entry.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

describe.each(NAMESPACES)("Nachrichten %s", (namespace) => {
  const reference = flatten(load(DEFAULT_LOCALE, namespace));

  it("ist in der Standardsprache gefuellt", () => {
    expect(Object.keys(reference).length).toBeGreaterThan(20);
  });

  it.each(SUPPORTED_LOCALES)("%s: gleiche Schluessel, keine leeren Texte, gleiche Platzhalter und Tags", (locale) => {
    const own = flatten(load(locale, namespace));
    expect(Object.keys(own).sort()).toEqual(Object.keys(reference).sort());
    for (const [key, text] of Object.entries(own)) {
      expect(text.trim().length, `${locale}/${namespace}:${key}`).toBeGreaterThan(0);
      expect(placeholders(text), `${locale}/${namespace}:${key}`).toEqual(placeholders(reference[key] ?? ""));
      expect(tags(text), `${locale}/${namespace}:${key}`).toEqual(tags(reference[key] ?? ""));
    }
  });

  it("ist wirklich uebersetzt: kaum identische Texte zwischen den Sprachen", () => {
    for (const locale of SUPPORTED_LOCALES) {
      if (locale === DEFAULT_LOCALE) continue;
      const own = flatten(load(locale, namespace));
      const keys = Object.keys(reference);
      const identical = keys.filter((key) => own[key] === reference[key] && /[a-zA-Z]{4,}/.test(reference[key] ?? ""));
      expect(identical.length / keys.length, `${locale}/${namespace}: ${identical.join(", ")}`).toBeLessThan(0.12);
    }
  });
});

describe("Verwendete Schluessel", () => {
  it("jede Validierungsmeldung der Formulare hat in jeder Sprache eine Uebersetzung", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const auth = flatten(load(locale, "auth"));
      for (const key of VALIDATION_KEYS) expect(auth[`validation.${key}`], `${locale}: validation.${key}`).toBeTruthy();
    }
  });

  /**
   * Statische Pruefung: Jeder woertlich angegebene Schluessel t("a.b") in den Dateien dieses Bereichs
   * existiert im jeweiligen Namensraum. Die Zuordnung Variable -> Namensraum folgt der Konvention
   * t = account, ta = auth, tc = common, te = errors (zusammengesetzte Schluessel werden nicht geprueft).
   */
  it("jeder woertlich verwendete Schluessel existiert im Namensraum", () => {
    const byVariable: Record<string, Record<string, string>> = {
      t: flatten(load(DEFAULT_LOCALE, "account")),
      ta: flatten(load(DEFAULT_LOCALE, "auth")),
      tc: flatten(load(DEFAULT_LOCALE, "common")),
      te: flatten(load(DEFAULT_LOCALE, "errors")),
    };
    const dirs = [
      path.join(ROOT, "src", "components", "shop", "account"),
      path.join(ROOT, "src", "app", "[locale]", "account"),
      path.join(ROOT, "src", "app", "[locale]", "login"),
      path.join(ROOT, "src", "app", "[locale]", "register"),
    ];
    const missing: string[] = [];
    let checked = 0;
    for (const file of dirs.flatMap(sourceFiles)) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/(?<![\w.])(t|ta|tc|te)(?:\.rich|\.has)?\(\s*"([A-Za-z0-9_.]+)"/g)) {
        const [, variable = "", key = ""] = match;
        checked++;
        if (!(key in (byVariable[variable] ?? {}))) missing.push(`${path.relative(ROOT, file)}: ${variable}("${key}")`);
      }
    }
    expect(checked).toBeGreaterThan(100);
    expect(missing).toEqual([]);
  });
});
