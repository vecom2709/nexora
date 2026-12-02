import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe as describeBase, expect, it } from "vitest";
import { installTsxLoader, loadModule } from "@/lib/ui/test-loader";

// tsconfig schreibt "jsx": "preserve" vor; die Komponenten werden deshalb ueber den Test-Loader geladen.
const canLoad = installTsxLoader();
const load = <T,>(file: string): T => (canLoad ? loadModule<T>(`src/components/ui/${file}.tsx`) : ({} as T));

const { ActionMessage, Alert, FormMessage } = load<typeof import("./alert")>("alert");
const { StatusBadge } = load<typeof import("./badge")>("badge");
const { Button } = load<typeof import("./button")>("button");
const { BarChart, LineChart } = load<typeof import("./chart")>("chart");
const { Checkbox, RadioGroup } = load<typeof import("./checkbox")>("checkbox");
const { Field } = load<typeof import("./field")>("field");
const { Input, Select } = load<typeof import("./input")>("input");
const { Breadcrumbs, Pagination } = load<typeof import("./navigation")>("navigation");
const { Price } = load<typeof import("./price")>("price");

// Aeltere Node-Versionen ohne module.registerHooks: Render-Tests ueberspringen statt scheitern.
const describe = canLoad ? describeBase : describeBase.skip;

const html = (element: ReactElement) => renderToStaticMarkup(element);
const attr = (markup: string, tag: string, name: string) => new RegExp(`<${tag}[^>]*\\s${name}="([^"]*)"`).exec(markup)?.[1];

describe("Field", () => {
  it("verknuepft Beschriftung, Hinweis und Fehler mit dem Feld", () => {
    const markup = html(
      h(Field, { label: "E-Mail", hint: "Für die Bestellbestätigung", error: ["Pflichtfeld"], required: true, children: h(Input, { name: "email", type: "email" }) }),
    );
    const id = attr(markup, "input", "id");
    expect(id).toBeTruthy();
    expect(attr(markup, "label", "for")).toBe(id);
    expect(attr(markup, "input", "aria-describedby")).toBe(`${id}-hint ${id}-error`);
    expect(attr(markup, "input", "aria-invalid")).toBe("true");
    expect(markup).toMatch(/<input[^>]*\srequired=""/);
    expect(markup).toContain(`id="${id}-error"`);
    expect(markup).toContain("Pflichtfeld");
  });

  it("setzt ohne Fehler weder aria-invalid noch eine Fehler-ID und behaelt eine eigene id", () => {
    const markup = html(h(Field, { label: "Land", children: h(Select, { id: "country", name: "country", options: [{ value: "IT", label: "Italien" }] }) }));
    expect(attr(markup, "select", "id")).toBe("country");
    expect(attr(markup, "label", "for")).toBe("country");
    expect(markup).not.toContain("aria-invalid");
    expect(markup).not.toContain("aria-describedby");
    expect(markup).toContain('<option value="IT">Italien</option>');
  });
});

describe("Checkbox und RadioGroup", () => {
  it("beschriftet das Kaestchen und meldet Fehler", () => {
    const markup = html(h(Checkbox, { name: "terms", label: "Ich akzeptiere die AGB", required: true, error: "Bitte bestätigen" }));
    const id = attr(markup, "input", "id");
    expect(attr(markup, "label", "for")).toBe(id);
    expect(attr(markup, "input", "aria-describedby")).toBe(`${id}-error`);
    expect(attr(markup, "input", "aria-invalid")).toBe("true");
  });

  it("gruppiert Radiobuttons unter einer Legende und waehlt den Standardwert vor", () => {
    const markup = html(
      h(RadioGroup, {
        legend: "Versandart",
        name: "shippingRateId",
        defaultValue: "express",
        options: [
          { value: "standard", label: "Standard", description: "3-5 Werktage" },
          { value: "express", label: "Express" },
        ],
      }),
    );
    expect(markup).toMatch(/<fieldset[^>]*><legend[^>]*>Versandart/);
    expect(markup.match(/type="radio"/g)).toHaveLength(2);
    expect(markup).toMatch(/<input[^>]*checked=""[^>]*value="express"|<input[^>]*value="express"[^>]*checked=""/);
    expect(markup).not.toMatch(/value="standard"[^>]*checked=""/);
  });

  it("verweist bei einem Gruppenfehler von jedem Radiobutton auf die Fehlermeldung", () => {
    const markup = html(
      h(RadioGroup, {
        legend: "Versandart",
        name: "shippingRateId",
        error: "Bitte eine Versandart wählen",
        options: [
          { value: "standard", label: "Standard", description: "3-5 Werktage" },
          { value: "express", label: "Express" },
        ],
      }),
    );
    const errorId = attr(markup, "fieldset", "aria-describedby");
    expect(errorId).toMatch(/-error$/);
    expect(markup).toContain(`id="${errorId}"`);
    const inputs = markup.match(/<input[^>]*type="radio"[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      expect(input).toContain('data-invalid="true"');
      expect(input).not.toContain("aria-invalid");
      expect(input).toContain(errorId);
    }
    expect(inputs[0]).toMatch(new RegExp(`aria-describedby="[^"]*-description ${errorId}"`));
    expect(inputs[1]).toMatch(new RegExp(`aria-describedby="${errorId}"`));
  });
});

describe("Button", () => {
  it("ist standardmaessig kein Submit-Button und sperrt sich beim Laden", () => {
    const idle = html(h(Button, null, "Speichern"));
    expect(attr(idle, "button", "type")).toBe("button");
    const loading = html(h(Button, { loading: true, type: "submit" }, "Speichern"));
    expect(loading).toMatch(/<button[^>]*disabled=""/);
    expect(attr(loading, "button", "aria-busy")).toBe("true");
    // Ohne loadingLabel kein fest verdrahteter (deutscher) Text: Spinner dekorativ, Zustand ueber aria-busy.
    expect(loading).not.toContain('role="status"');
    expect(loading).not.toContain("Wird geladen");
    const labelled = html(h(Button, { loading: true, loadingLabel: "Caricamento …" }, "Salva"));
    expect(labelled).toContain('role="status"');
    expect(labelled).toContain("Caricamento …");
  });

  it("gibt sein Aussehen mit asChild an einen Link weiter", () => {
    const markup = html(h(Button, { asChild: true, variant: "outline" }, h("a", { href: "/de/cart", className: "extra" }, "Zum Warenkorb")));
    expect(markup).toMatch(/^<a /);
    expect(attr(markup, "a", "href")).toBe("/de/cart");
    expect(attr(markup, "a", "class")).toContain("border-border-strong");
    expect(attr(markup, "a", "class")).toContain("extra");
    expect(markup).not.toContain("<button");
  });
});

describe("Price", () => {
  it("formatiert Cent-Betraege in der Sprache und zeigt den Streichpreis nur bei echter Reduzierung", () => {
    const reduced = html(h(Price, { cents: 1999, compareAtCents: 2499, locale: "de" }));
    expect(reduced).toContain("19,99");
    expect(reduced).toMatch(/<del[^>]*>24,99/);
    expect(reduced).toContain("Regulärer Preis");

    for (const compareAtCents of [null, 1999, 1500]) {
      expect(html(h(Price, { cents: 1999, compareAtCents, locale: "de" }))).not.toContain("<del");
    }
    expect(html(h(Price, { cents: 123456, locale: "en" }))).toContain("€1,234.56");
  });
});

describe("StatusBadge", () => {
  it("zeigt die deutsche Bezeichnung oder die uebergebene Uebersetzung", () => {
    expect(html(h(StatusBadge, { kind: "order", status: "pending_payment" }))).toContain("Zahlung offen");
    expect(html(h(StatusBadge, { kind: "order", status: "shipped", label: "Spedito" }))).toContain("Spedito");
    expect(html(h(StatusBadge, { kind: "job", status: "dead" }))).toContain("text-danger");
  });
});

describe("Meldungen", () => {
  it("haelt die Live-Region auch ohne Inhalt im DOM", () => {
    const empty = html(h(FormMessage, null));
    expect(empty).toContain('role="alert"');
    expect(empty).not.toContain("<p");
  });

  it("zeigt Fehlercode, Formularfehler und Erfolg einer Server Action", () => {
    expect(html(h(ActionMessage, { result: { ok: false, code: "forbidden" } }))).toContain("Sie haben keine Berechtigung");
    expect(html(h(ActionMessage, { result: { ok: false, code: "validation", fieldErrors: { _form: ["Passwörter stimmen nicht überein"] } } }))).toContain(
      "Passwörter stimmen nicht überein",
    );
    expect(html(h(ActionMessage, { result: { ok: false, code: "out_of_stock" }, translate: (code) => `übersetzt:${code}` }))).toContain("übersetzt:out_of_stock");
    const success = html(h(ActionMessage, { result: { ok: true, data: null }, success: "Gespeichert" }));
    expect(success).toContain("Gespeichert");
    expect(success).toContain('role="status"');
    expect(html(h(ActionMessage, { result: null }))).not.toContain("<p");
  });

  it("liest nur ausdruecklich als live markierte Hinweise vor", () => {
    expect(html(h(Alert, { tone: "danger", title: "Fehler" }))).not.toContain("role=");
    expect(html(h(Alert, { tone: "danger", title: "Fehler", live: true }))).toContain('role="alert"');
    expect(html(h(Alert, { tone: "success", title: "Ok", live: true }))).toContain('role="status"');
  });
});

describe("Pagination und Breadcrumbs", () => {
  it("rendert nichts bei einer einzigen Seite", () => {
    expect(html(h(Pagination, { page: 1, pageCount: 1, hrefFor: (p) => `?page=${p}` }))).toBe("");
  });

  it("verlinkt Seiten, markiert die aktuelle und setzt rel prev/next", () => {
    const markup = html(h(Pagination, { page: 3, pageCount: 10, hrefFor: (p) => `/admin/orders?page=${p}`, linkComponent: "a" }));
    expect(markup).toContain('aria-current="page"');
    expect(markup).toMatch(/<a[^>]*href="\/admin\/orders\?page=2"[^>]*rel="prev"/);
    expect(markup).toMatch(/<a[^>]*href="\/admin\/orders\?page=4"[^>]*rel="next"/);
    expect(markup).toContain('aria-label="Seite 10"');
    expect(markup).not.toContain('href="/admin/orders?page=3"');
  });

  it("verlinkt alle Kruemel ausser dem letzten", () => {
    const markup = html(
      h(Breadcrumbs, { linkComponent: "a", items: [{ label: "Bestellungen", href: "/admin/orders" }, { label: "O-2026-000012", href: "/admin/orders/1" }] }),
    );
    expect(markup.match(/<a /g)).toHaveLength(1);
    expect(markup).toMatch(/<span aria-current="page"[^>]*>O-2026-000012/);
  });
});

describe("Diagramme", () => {
  const data = [
    { label: "Jan", value: 120000 },
    { label: "Feb", value: 87000 },
    { label: "Mrz", value: -15000 },
  ];
  const formatValue = (value: number) => `${value / 100} EUR`;

  it("benennt die Grafik und liefert dieselben Werte als Tabelle", () => {
    for (const Chart of [LineChart, BarChart]) {
      const markup = html(h(Chart, { title: "Umsatz", description: "Letzte drei Monate", data, formatValue }));
      const titleId = attr(markup, "svg", "aria-labelledby");
      expect(attr(markup, "svg", "role")).toBe("img");
      expect(markup).toContain(`id="${titleId}"`);
      expect(markup).toContain("<details");
      expect(markup).toContain("<caption");
      for (const datum of data) {
        expect(markup).toContain(`<th scope="row" class="px-3 py-2 font-normal text-foreground">${datum.label}</th>`);
        expect(markup).toContain(`${formatValue(datum.value)}</td>`);
      }
      expect(markup).not.toContain("NaN");
    }
  });

  it("zeichnet negative Balken von der Nulllinie nach unten in der Warnfarbe", () => {
    const markup = html(h(BarChart, { title: "Ergebnis", data, formatValue }));
    const rects = [...markup.matchAll(/<rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"[^>]*fill="([^"]+)"/g)];
    expect(rects).toHaveLength(3);
    const [jan, , mrz] = rects;
    expect(mrz?.[3]).toBe("var(--danger)");
    // Der negative Balken beginnt dort, wo der positive endet (Nulllinie).
    expect(Number(mrz?.[1])).toBeCloseTo(Number(jan?.[1]) + Number(jan?.[2]), 1);
  });

  it("zeigt bei leeren Daten einen Hinweis statt einer leeren Grafik", () => {
    const markup = html(h(LineChart, { title: "Umsatz", data: [] }));
    expect(markup).not.toContain("<svg");
    expect(markup).toContain("Keine Daten");
  });
});
