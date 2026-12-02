import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { loadNamespaces, type MessageTree } from "@/i18n/namespaces";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "@/lib/countries";
import { isKnownErrorCode } from "@/lib/ui/errors";
import { cartQuantityErrorCode, CHECKOUT_ERROR_CODES, CODE_FIELD_ERRORS, isCheckoutErrorCode, normalizeErrorCode } from "./error-codes";
import { completedProgressSteps, ORDER_PROGRESS_STEPS, orderTotals, safeExternalUrl, safeImageSrc, taxNoteKind, vatLines } from "./totals";

/** Namensraeume, die der Bereich Warenkorb/Kasse/Bestellung vollstaendig liefert. */
const OWN = ["cart", "checkout", "order"] as const;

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

const NUMERIC = new Set(["count", "quantity", "min", "max", "done", "total"]);

describe.each(OWN)("Namensraum %s", (namespace) => {
  it("hat in allen Sprachen dieselben Schluessel, keine leeren Texte, dieselben Platzhalter und Tags", async () => {
    const reference = flatten((await loadNamespaces(DEFAULT_LOCALE))[namespace]);
    expect(Object.keys(reference).length).toBeGreaterThan(30);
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
      // Die Schluessel werden dynamisch durchlaufen; die strenge Schluesseltypisierung von next-intl entfaellt dafuer.
      const t = createTranslator({
        locale,
        messages: messages as unknown as Record<string, MessageTree>,
        namespace,
        onError: (error) => errors.push(error.message),
      }) as unknown as { markup: (key: string, values: Record<string, string | number | ((chunks: string) => string)>) => string };
      for (const [key, text] of Object.entries(flatten(messages[namespace]))) {
        const values: Record<string, string | number | ((chunks: string) => string)> = {};
        for (const name of placeholders(text)) values[name] = NUMERIC.has(name) ? 2 : "Wert";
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
  const root = process.cwd();
  const KNOWN_NAMESPACES = ["cart", "checkout", "order", "common", "errors"];

  function sourceFiles(): string[] {
    const componentDir = "src/components/shop/checkout";
    return [
      ...readdirSync(path.join(root, componentDir))
        .filter((file) => file.endsWith(".tsx"))
        .map((file) => `${componentDir}/${file}`),
      "src/app/[locale]/cart/page.tsx",
      "src/app/[locale]/checkout/page.tsx",
      "src/app/[locale]/order/[number]/page.tsx",
    ];
  }

  /** Alle woertlich im Code verwendeten Schluessel je Uebersetzer-Variable. */
  function usedKeys(): { namespace: string; key: string; file: string }[] {
    const found: { namespace: string; key: string; file: string }[] = [];
    for (const file of sourceFiles()) {
      const source = readFileSync(path.join(root, file), "utf8");
      const variables = new Map<string, string>();
      for (const match of source.matchAll(/const (\w+) = useTranslations\("(\w+)"\)/g)) variables.set(match[1] ?? "", match[2] ?? "");
      for (const match of source.matchAll(/const (\w+) = await getTranslations\(\{ locale, namespace: "(\w+)" \}\)/g)) {
        variables.set(match[1] ?? "", match[2] ?? "");
      }
      // const [t, tCommon, ...] = await Promise.all([getTranslations(...), getTranslations(...), ...]) - Reihenfolge zaehlt.
      const destructured = /const \[([\w,\s]+)\] = await Promise\.all\(\[([\s\S]*?)\]\);/.exec(source);
      if (destructured) {
        const names = (destructured[1] ?? "").split(",").map((name) => name.trim());
        const namespaces = [...(destructured[2] ?? "").matchAll(/getTranslations\(\{ locale, namespace: "(\w+)" \}\)/g)].map((match) => match[1] ?? "");
        // Die Uebersetzer stehen in diesen Seiten immer am Anfang der Liste.
        namespaces.forEach((namespace, index) => {
          const name = names[index];
          if (name) variables.set(name, namespace);
        });
      }
      for (const [variable, namespace] of variables) {
        expect(KNOWN_NAMESPACES, `${file}: ${variable}`).toContain(namespace);
        const pattern = new RegExp(`\\b${variable}(?:\\.rich|\\.markup|\\.has)?\\(\\s*"([A-Za-z0-9_.]+)"`, "g");
        for (const match of source.matchAll(pattern)) found.push({ namespace, key: match[1] ?? "", file });
      }
    }
    return found;
  }

  it("findet die Schluessel aus dem Code in den Nachrichten aller Sprachen", async () => {
    const used = usedKeys();
    // Der Abgleich muss tatsaechlich etwas pruefen - auch die Texte der Seiten.
    expect(used.filter((entry) => entry.namespace === "cart").length).toBeGreaterThan(25);
    expect(used.filter((entry) => entry.namespace === "checkout").length).toBeGreaterThan(70);
    expect(used.filter((entry) => entry.namespace === "order").length).toBeGreaterThan(45);
    expect(used.some((entry) => entry.file.endsWith("order/[number]/page.tsx") && entry.key === "a11y.newWindow" && entry.namespace === "common")).toBe(true);
    expect(used.some((entry) => entry.file.endsWith("checkout/page.tsx") && entry.key === "paymentUnavailable.title")).toBe(true);
    for (const locale of SUPPORTED_LOCALES) {
      const messages = await loadNamespaces(locale);
      for (const { namespace, key, file } of used) {
        const tree = messages[namespace as keyof typeof messages];
        expect(tree, `${file}: Namensraum ${namespace}`).toBeDefined();
        expect(flatten(tree), `${locale}/${namespace}:${key} (${file})`).toHaveProperty([key]);
      }
    }
  });

  it("nutzt jeden Schluessel der eigenen Namensraeume (keine toten Texte)", async () => {
    const used = usedKeys();
    const messages = await loadNamespaces(DEFAULT_LOCALE);
    // Dynamisch gebildete Schluessel: Validierung, Fehlercodes, Fortschrittsschritte, Dokumentarten.
    const dynamic = [/^checkout:validation\./, /^checkout:errors\./, /^order:progress\.steps\./, /^order:documents\.types\./];
    for (const namespace of OWN) {
      const usedHere = new Set(used.filter((entry) => entry.namespace === namespace).map((entry) => entry.key));
      for (const key of Object.keys(flatten(messages[namespace]))) {
        if (dynamic.some((pattern) => pattern.test(`${namespace}:${key}`))) continue;
        expect(usedHere.has(key), `${namespace}:${key} wird nirgends verwendet`).toBe(true);
      }
    }
  });

  it("hat fuer jede Validierungsmeldung des Kassenschemas einen Text", async () => {
    const schemaSource = readFileSync(path.join(root, "src/components/shop/checkout/schema.ts"), "utf8");
    const keys = new Set<string>(["invalid", "summary"]);
    // addIssue({ ..., message: bedingung ? "a" : "b" }): alle Meldungsschluessel hinter "message:" (issue.message ist kein Literal).
    for (const match of schemaSource.matchAll(/message: ([^\n]*)/g)) {
      for (const literal of (match[1] ?? "").matchAll(/"([a-z][A-Za-z]+)"/g)) keys.add(literal[1] ?? "");
    }
    // Meldungen der zod-Pruefungen stehen immer als letztes Argument: z.string("required"), .max(max, "tooLong"), .refine(..., "phone").
    for (const match of schemaSource.matchAll(/[(,]\s*"([a-z][A-Za-z]+)"\)/g)) keys.add(match[1] ?? "");
    for (const mapped of Object.values(CODE_FIELD_ERRORS)) keys.add(mapped.message);
    // Der Abgleich muss die bekannten Meldungen tatsaechlich gefunden haben.
    for (const expected of ["required", "tooLong", "email", "phone", "postalCodeIt", "provinceIt", "sdiOrPecRequired", "termsRequired", "shippingRequired", "vatNumberIt"]) {
      expect(keys, expected).toContain(expected);
    }
    for (const locale of SUPPORTED_LOCALES) {
      const checkout = flatten((await loadNamespaces(locale)).checkout);
      for (const key of keys) expect(checkout, `${locale}: validation.${key}`).toHaveProperty([`validation.${key}`]);
    }
  });

  it("hat fuer Fortschritt, Dokumentarten und bereichseigene Fehlercodes in jeder Sprache einen Text", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const messages = await loadNamespaces(locale);
      const order = flatten(messages.order);
      const checkout = flatten(messages.checkout);
      for (const step of ORDER_PROGRESS_STEPS) expect(order, `${locale}: ${step}`).toHaveProperty([`progress.steps.${step}`]);
      for (const type of ["invoice", "receipt", "credit_note", "other"]) expect(order, `${locale}: ${type}`).toHaveProperty([`documents.types.${type}`]);
      for (const code of CHECKOUT_ERROR_CODES) expect(checkout, `${locale}: ${code}`).toHaveProperty([`errors.${code}`]);
    }
  });

  it("beschriftet den Bestell-Button in jeder Sprache eindeutig als zahlungspflichtig", async () => {
    const expected: Record<string, string> = {
      it: "Ordina con obbligo di pagamento",
      de: "Zahlungspflichtig bestellen",
      en: "Order with obligation to pay",
      fr: "Commander avec obligation de paiement",
      es: "Pedido con obligación de pago",
    };
    for (const locale of SUPPORTED_LOCALES) {
      expect(flatten((await loadNamespaces(locale)).checkout).submit, locale).toBe(expected[locale]);
    }
  });

  it("nennt im Hinweis zum regime forfettario keine ausgewiesene Steuer und im Warenkorb keine Steuerart", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const messages = await loadNamespaces(locale);
      expect(flatten(messages.cart)["summary.note"], locale).not.toMatch(/MwSt|Mehrwertsteuer|Umsatzsteuer|\bIVA\b|\bVAT\b|\bTVA\b/i);
      expect(flatten(messages.checkout)["tax.noVat"], locale).toMatch(/forfettario/);
    }
  });
});

describe("Fehlercodes", () => {
  it("bildet Modul-Codes nur auf uebersetzte Codes ab", () => {
    for (const code of ["quantity_exceeds_stock", "discount_not_found", "discount_exhausted", "shipping_rate_not_found", "stripe_live_not_confirmed", "stripe_error", "validation_failed", "vat_number_invalid"]) {
      const normalized = normalizeErrorCode(code);
      expect(isKnownErrorCode(normalized) || isCheckoutErrorCode(normalized), `${code} -> ${normalized}`).toBe(true);
    }
    expect(normalizeErrorCode("stripe_live_not_confirmed")).toBe("stripe_not_configured");
    expect(normalizeErrorCode("rate_limited")).toBe("rate_limited");
  });

  it("meldet eine vom Eingabeschema abgelehnte Menge als uebersetzten Mengenfehler", () => {
    const schema = z.object({ variantId: z.uuid(), quantity: z.number().int().min(0).max(99) });
    const id = "6f1c2a4e-2b3d-4c5e-8f90-123456789abc";
    const issuesOf = (input: unknown) => schema.safeParse(input).error?.issues ?? [];
    expect(cartQuantityErrorCode(issuesOf({ variantId: id, quantity: 100 }))).toBe("quantity_limit");
    expect(cartQuantityErrorCode(issuesOf({ variantId: id, quantity: -1 }))).toBe("quantity_invalid");
    expect(cartQuantityErrorCode(issuesOf({ variantId: id, quantity: 1.5 }))).toBe("quantity_invalid");
    expect(cartQuantityErrorCode(issuesOf({ variantId: "nicht-gueltig", quantity: 1 }))).toBeNull();
    expect(cartQuantityErrorCode(issuesOf({ variantId: id, quantity: 1 }))).toBeNull();
    for (const code of ["quantity_limit", "quantity_invalid"]) expect(isKnownErrorCode(normalizeErrorCode(code)), code).toBe(true);
  });

  it("ordnet Feldfehler nur bekannten Formularfeldern zu", () => {
    const fields = ["vatNumber", "sdiCode", "codiceFiscale", "shipping.country", "shippingRateId", "termsAccepted"];
    for (const mapped of Object.values(CODE_FIELD_ERRORS)) expect(fields).toContain(mapped.field);
  });
});

describe("Summen und Anzeigehilfen", () => {
  it("leitet die Fortschrittsschritte aus dem Bestellstatus ab", () => {
    expect(completedProgressSteps("pending_payment")).toBe(1);
    expect(completedProgressSteps("paid")).toBe(2);
    expect(completedProgressSteps("processing")).toBe(3);
    expect(completedProgressSteps("shipped")).toBe(4);
    expect(completedProgressSteps("delivered")).toBe(ORDER_PROGRESS_STEPS.length);
    expect(completedProgressSteps("partially_refunded", false)).toBe(2);
    expect(completedProgressSteps("partially_refunded", true)).toBe(4);
    expect(completedProgressSteps("cancelled")).toBeNull();
    expect(completedProgressSteps("refunded")).toBeNull();
  });

  it("unterscheidet die Steuerhinweise nach Behandlung", () => {
    expect(taxNoteKind("domestic")).toBe("vat");
    expect(taxNoteKind("oss")).toBe("vat");
    expect(taxNoteKind("reverse_charge")).toBe("reverse_charge");
    expect(taxNoteKind("forfettario_no_vat")).toBe("no_vat");
    expect(
      vatLines([
        { rateBp: 2200, netCents: 1000, vatCents: 220, grossCents: 1220 },
        { rateBp: 0, netCents: 500, vatCents: 0, grossCents: 500 },
        { rateBp: 1000, netCents: 1000, vatCents: 100, grossCents: 1100 },
      ]).map((line) => line.rateBp),
    ).toEqual([1000, 2200]);
  });

  it("berechnet die Versandkosten der Bestellung aus Endbetrag und Positionen", () => {
    const totals = orderTotals({
      items: [
        { id: "a", name: "A", variantTitle: "", sku: "A-1", quantity: 2, unitGrossCents: 1500, grossCents: 3000, vatRateBp: 2200 },
        { id: "b", name: "B", variantTitle: "", sku: "B-1", quantity: 1, unitGrossCents: 990, grossCents: 990, vatRateBp: 2200 },
      ],
      totalCents: 4580,
      refundedCents: 0,
      discountNetCents: 0,
    });
    expect(totals).toEqual({ itemsCents: 3990, shippingCents: 590, totalCents: 4580, refundedCents: 0, hasDiscount: false });
  });

  it("gibt nur http(s)-Adressen als Link und nur https bzw. lokale Pfade als Bild aus", () => {
    expect(safeExternalUrl("https://tracking.example.com/123")).toBe("https://tracking.example.com/123");
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("nicht eine adresse")).toBeNull();
    expect(safeExternalUrl(null)).toBeNull();
    expect(safeImageSrc("/images/a.jpg")).toBe("/images/a.jpg");
    expect(safeImageSrc("//fremd.example.com/a.jpg")).toBeNull();
    expect(safeImageSrc("http://unsicher.example.com/a.jpg")).toBeNull();
    expect(safeImageSrc("https://cdn.example.com/a.jpg")).toBe("https://cdn.example.com/a.jpg");
  });
});
