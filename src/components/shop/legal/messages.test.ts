import { readFileSync } from "node:fs";
import path from "node:path";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { loadNamespaces, type MessageTree } from "@/i18n/namespaces";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { shopSettingsSchema } from "@/server/settings";
import { LEGAL_DOC_IDS } from "./completeness";
import { buildLegalDocument, COMPONENT_MESSAGE_KEYS, documentMessageKeys } from "./documents";
import { buildLegalFacts, type LegalFacts } from "./facts";

function flatten(tree: MessageTree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out[full] = value;
    else Object.assign(out, flatten(value, full));
  }
  return out;
}

/** Namen der ICU-Platzhalter auf oberster Ebene, z. B. "{days, plural, ...}" -> days. */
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

/** Namen der Rich-Text-Tags ("<imprint>…</imprint>"). */
function tags(message: string): string[] {
  return [...new Set([...message.matchAll(/<([A-Za-z][A-Za-z0-9]*)>/g)].map((match) => match[1] ?? ""))].sort();
}

async function legal(locale: Locale): Promise<Record<string, string>> {
  return flatten((await loadNamespaces(locale)).legal);
}

/** Werte, die die Seite an jeden Text uebergibt (legal-page.tsx) bzw. die Bausteine an ihre Texte. */
const PAGE_VALUES = ["shop", "days", "timeoutMinutes", "ossThreshold"];
const PAGE_TAGS = ["imprint", "terms", "withdrawal", "shipping", "account"];
const COMPONENT_VALUES: Record<string, string[]> = {
  "ui.updated": ["date"],
  "ui.sectionLink": ["title"],
  "shippingPayment.table.weightUpTo": ["max"],
  "shippingPayment.table.weightFrom": ["min"],
  "shippingPayment.table.weightRange": ["max", "min"],
  "shippingPayment.table.freeAbove": ["amount"],
  "shippingPayment.table.days": ["days"],
  "shippingPayment.table.daysRange": ["max", "min"],
};

/** Alle Auspraegungen, in denen ein Dokument andere Textbausteine waehlt. */
function factVariants(): LegalFacts[] {
  const variants: LegalFacts[] = [];
  const company = {
    legalName: "Bottega Prova di Test Persona",
    address: { line1: "Via della Prova 1", postalCode: "20121", city: "Milano", province: "MI", country: "IT" },
    email: "info@bottega-prova.test",
  };
  for (const regime of ["forfettario", "ordinario"] as const) {
    for (const pricesIncludeVat of [true, false]) {
      for (const ossRegistered of [true, false]) {
        for (const withCompany of [true, false]) {
          const settings = shopSettingsSchema.parse({
            tax: { regime, pricesIncludeVat, ossRegistered },
            company: withCompany ? company : {},
            legal: { extraImprint: withCompany ? "Zusatz" : "" },
          });
          const facts = buildLegalFacts(settings);
          variants.push(facts, { ...facts, returnCosts: "seller" });
        }
      }
    }
  }
  return variants;
}

function allDocumentKeys(): Set<string> {
  const keys = new Set<string>();
  for (const facts of factVariants()) {
    for (const id of LEGAL_DOC_IDS) for (const key of documentMessageKeys(buildLegalDocument(id, facts))) keys.add(key);
  }
  return keys;
}

describe("Namensraum legal", () => {
  it("hat in allen Sprachen dieselben Schluessel, keine leeren Texte, dieselben Platzhalter und Tags", async () => {
    const reference = await legal(DEFAULT_LOCALE);
    expect(Object.keys(reference).length).toBeGreaterThan(250);
    for (const locale of SUPPORTED_LOCALES) {
      const own = await legal(locale);
      expect(Object.keys(own).sort(), locale).toEqual(Object.keys(reference).sort());
      for (const [key, text] of Object.entries(own)) {
        expect(text.trim().length, `${locale}:${key}`).toBeGreaterThan(0);
        expect(placeholders(text), `${locale}:${key}`).toEqual(placeholders(reference[key] ?? ""));
        expect(tags(text), `${locale}:${key}`).toEqual(tags(reference[key] ?? ""));
      }
    }
  });

  it("enthaelt nur gueltige ICU-Texte, die sich in jeder Sprache formatieren lassen", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const messages = await loadNamespaces(locale);
      const errors: string[] = [];
      // Die Schluessel werden dynamisch durchlaufen; die strenge Schluesseltypisierung von next-intl entfaellt dafuer.
      const t = createTranslator({
        locale,
        messages: messages as unknown as Record<string, MessageTree>,
        namespace: "legal",
        onError: (error) => errors.push(error.message),
      }) as unknown as { markup: (key: string, values: Record<string, string | number | ((chunks: string) => string)>) => string };
      for (const [key, text] of Object.entries(flatten(messages.legal))) {
        const values: Record<string, string | number | ((chunks: string) => string)> = {};
        for (const name of placeholders(text)) values[name] = ["days", "timeoutMinutes"].includes(name) ? 14 : "Beispiel";
        if (key === "shippingPayment.table.daysRange") Object.assign(values, { min: 2, max: 4 });
        for (const tag of tags(text)) values[tag] = (chunks) => `[${chunks}]`;
        const formatted = t.markup(key, values);
        expect(errors, `${locale}:${key}`).toEqual([]);
        expect(formatted, `${locale}:${key}`).not.toMatch(/[{}]|<\/?[a-z]+>/);
      }
    }
  });

  it("uebersetzt tatsaechlich (die Sprachen sind keine Kopien voneinander)", async () => {
    const reference = await legal(DEFAULT_LOCALE);
    const keys = Object.keys(reference);
    for (const locale of SUPPORTED_LOCALES.filter((entry) => entry !== DEFAULT_LOCALE)) {
      const own = await legal(locale);
      const identical = keys.filter((key) => own[key] === reference[key]).length;
      expect(identical / keys.length, locale).toBeLessThan(0.05);
    }
  });

  it("bildet die Mehrzahl der Lieferzeit in jeder Sprache", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const messages = await loadNamespaces(locale);
      const t = createTranslator({ locale, messages: messages as unknown as Record<string, MessageTree>, namespace: "legal" }) as unknown as (
        key: string,
        values: Record<string, number>,
      ) => string;
      const one = t("shippingPayment.table.days", { days: 1 });
      const many = t("shippingPayment.table.days", { days: 3 });
      expect(one, locale).toMatch(/^1\s/);
      expect(many, locale).toMatch(/^3\s/);
      expect(one.replace("1", ""), locale).not.toBe(many.replace("3", ""));
    }
  });
});

describe("Verwendete Schluessel", () => {
  it("findet jeden Textbaustein jeder Dokument-Auspraegung in allen Sprachen", async () => {
    const used = allDocumentKeys();
    expect(used.size).toBeGreaterThan(150);
    for (const locale of SUPPORTED_LOCALES) {
      const own = await legal(locale);
      for (const key of used) expect(own, `${locale}:${key}`).toHaveProperty([key]);
      for (const key of COMPONENT_MESSAGE_KEYS) expect(own, `${locale}:${key}`).toHaveProperty([key]);
    }
  });

  it("enthaelt keine Texte, die nirgends verwendet werden", async () => {
    const used = new Set<string>([...allDocumentKeys(), ...COMPONENT_MESSAGE_KEYS]);
    const unused = Object.keys(await legal(DEFAULT_LOCALE)).filter((key) => !used.has(key));
    expect(unused).toEqual([]);
  });

  it("verwendet in den Bausteinen nur Schluessel, die als Baustein-Schluessel gefuehrt sind", () => {
    const root = path.join(process.cwd(), "src/components/shop/legal");
    const known = new Set<string>(COMPONENT_MESSAGE_KEYS);
    const found: string[] = [];
    for (const file of ["widgets.tsx", "legal-page.tsx"]) {
      const source = readFileSync(path.join(root, file), "utf8");
      for (const match of source.matchAll(/\btext\(\s*"([A-Za-z0-9_.]+)"/g)) found.push(match[1] ?? "");
      // Zusammengesetzte Schluessel der Cookie-Tabelle: privacy.cookieTable.<zeile>.<spalte>
      expect(source).not.toMatch(/\bt\(\s*"/);
    }
    const loading = readFileSync(path.join(process.cwd(), "src/app/[locale]/legal/loading.tsx"), "utf8");
    for (const match of loading.matchAll(/\bt\(\s*"([A-Za-z0-9_.]+)"/g)) found.push(match[1] ?? "");
    expect(found.length).toBeGreaterThan(40);
    for (const key of found) expect(known.has(key), key).toBe(true);
    // Umgekehrt: jeder gefuehrte Schluessel kommt im Code vor (woertlich oder ueber die Cookie-Zeilen).
    const literal = new Set(found);
    const missing = COMPONENT_MESSAGE_KEYS.filter((key) => !literal.has(key) && !/^privacy\.cookieTable\.(cart|session|wishlist|locale|theme|notice|compare)\./.test(key));
    expect(missing).toEqual([]);
  });

  it("uebergibt jedem Text genau die Werte und Verweise, die er erwartet", async () => {
    const documentKeys = allDocumentKeys();
    for (const locale of SUPPORTED_LOCALES) {
      const own = await legal(locale);
      for (const key of documentKeys) {
        // Titel, Beschreibung und Abschnittsueberschriften werden ohne Werte ausgegeben.
        const plain = key.endsWith(".title") || key.endsWith(".description");
        for (const name of placeholders(own[key] ?? "")) expect(plain ? [] : PAGE_VALUES, `${locale}:${key} {${name}}`).toContain(name);
        for (const tag of tags(own[key] ?? "")) expect(plain ? [] : PAGE_TAGS, `${locale}:${key} <${tag}>`).toContain(tag);
      }
      for (const key of COMPONENT_MESSAGE_KEYS) {
        expect(placeholders(own[key] ?? ""), `${locale}:${key}`).toEqual(COMPONENT_VALUES[key] ?? []);
        expect(tags(own[key] ?? ""), `${locale}:${key}`).toEqual([]);
      }
    }
  });
});

describe("Inhaltliche Mindestanforderungen", () => {
  it("setzt keinen Link zur eingestellten OS-Plattform und enthaelt keine Platzhalter oder Web-Adressen fremder Dienste", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const [key, text] of Object.entries(await legal(locale))) {
        expect(text, `${locale}:${key}`).not.toMatch(/ec\.europa\.eu|consumers\/odr|https?:\/\//i);
        expect(text, `${locale}:${key}`).not.toMatch(/\[[^\]]*\]|\blorem\b|\bTODO\b|\bxxx/);
      }
    }
  });

  it("nennt in jeder Sprache die gesetzlichen Eckpunkte", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const own = await legal(locale);
      // Widerrufsfrist kommt aus den Einstellungen.
      expect(own["withdrawal.right.p1"], locale).toContain("{days}");
      expect(own["withdrawal.right.p2"], locale).toContain("{days}");
      // Ausnahmen nach Art. 59 Codice del Consumo.
      expect(own["withdrawal.exceptions.p1"], locale).toMatch(/59/);
      // Gewaehrleistung: Art. 128 ff., zwei Jahre.
      expect(own["terms.warranty.p1"], locale).toMatch(/128/);
      // Aufbewahrung nach Art. 2220 Codice Civile, Aufsichtsbehoerde, Einstellung der OS-Plattform.
      expect(own["privacy.retention.items.accounting"], locale).toMatch(/2220/);
      expect(own["privacy.complaint.p1"], locale).toContain("Garante per la protezione dei dati personali");
      expect(own["imprint.disputes.p3"], locale).toMatch(/2025/);
      // Zahlungsdienstleister und zwingendes Verbraucherrecht des Wohnsitzstaats.
      expect(own["terms.payment.p1"], locale).toContain("Stripe");
      expect(own["terms.law.p2"], locale).toMatch(/593\/2008/);
    }
  });
});
