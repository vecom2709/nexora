import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { zodFieldErrors } from "@/lib/ui/action";
import { opsErrorMessage } from "./error-text";
import { purchaseOrderCancelReasonLabel } from "./labels";
import { auditDataOf, formatAuditData, jobPayloadSummary } from "./log-display";
import { buildHref, dateParam, enumParam, isUuid, pageParam, param, uuidParam } from "./search-params";
import { OTHER_CARRIER, parseShipmentForm } from "./shipment-input";
import { hasCatalogSource, orderChannelOf, selectableAdapters, type AdapterInfo } from "./supplier-view";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function fieldErrorsOf(fn: () => unknown): Record<string, string[]> {
  try {
    fn();
  } catch (error) {
    if (error instanceof ZodError) return zodFieldErrors(error);
    throw error;
  }
  throw new Error("Es wurde kein Fehler geworfen.");
}

describe("parseShipmentForm", () => {
  it("uebernimmt Paketdienst, Nummer, URL und Datum", () => {
    const input = parseShipmentForm(
      form({ carrier: "DHL", carrierOther: "wird ignoriert", trackingNumber: " JD0123 ", trackingUrl: "https://example.com/t/1", shippedAt: "2026-03-05" }),
    );
    expect(input).toEqual({
      carrier: "DHL",
      trackingNumber: "JD0123",
      trackingUrl: "https://example.com/t/1",
      shippedAt: new Date("2026-03-05T12:00:00.000Z"),
    });
  });

  it("nimmt bei 'Anderer Paketdienst' das Freitextfeld und laesst leere Angaben weg", () => {
    const input = parseShipmentForm(form({ carrier: OTHER_CARRIER, carrierOther: " Nexive ", trackingNumber: "X1", trackingUrl: "", shippedAt: "" }));
    expect(input).toEqual({ carrier: "Nexive", trackingNumber: "X1", trackingUrl: null });
    expect("shippedAt" in input).toBe(false);
  });

  it("verlangt Sendungsnummer oder Tracking-URL", () => {
    expect(fieldErrorsOf(() => parseShipmentForm(form({ carrier: "GLS" })))).toHaveProperty("trackingNumber");
    expect(parseShipmentForm(form({ trackingUrl: "https://example.com/x" })).trackingNumber).toBeNull();
  });

  it("meldet Fehler am jeweiligen Feld", () => {
    const errors = fieldErrorsOf(() =>
      parseShipmentForm(form({ carrier: OTHER_CARRIER, carrierOther: "", trackingNumber: "1", trackingUrl: "javascript:alert(1)", shippedAt: "2026-02-31" })),
    );
    expect(Object.keys(errors).sort()).toEqual(["carrierOther", "shippedAt", "trackingUrl"]);
  });

  it("lehnt ein Versanddatum in der Zukunft ab", () => {
    const future = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    expect(fieldErrorsOf(() => parseShipmentForm(form({ trackingNumber: "1", shippedAt: future })))).toHaveProperty("shippedAt");
  });
});

describe("Lieferanten-Anzeige", () => {
  const adapters: AdapterInfo[] = [
    { key: "csv_feed", capabilities: { catalog: true, orders: false, tracking: false } },
    { key: "email", capabilities: { catalog: false, orders: true, tracking: false } },
    { key: "manual", capabilities: { catalog: false, orders: true, tracking: false } },
    { key: "acme", capabilities: { catalog: true, orders: true, tracking: true } },
    { key: "catalog_only", capabilities: { catalog: true, orders: false, tracking: false } },
  ];

  it("bietet nur eigene Adapter zur Auswahl an", () => {
    expect(selectableAdapters(adapters).map((a) => a.key)).toEqual(["acme", "catalog_only"]);
    expect(selectableAdapters(adapters)[0]?.label).toBe("acme (Katalog, Bestellungen, Sendungsdaten)");
  });

  it("bestimmt den Bestellweg wie das Lieferantenmodul", () => {
    expect(orderChannelOf({ type: "api", adapter: "acme", orderEmail: "a@example.com" }, adapters)).toBe("api");
    expect(orderChannelOf({ type: "api", adapter: "catalog_only", orderEmail: "a@example.com" }, adapters)).toBe("email");
    expect(orderChannelOf({ type: "api", adapter: "fehlt", orderEmail: null }, adapters)).toBe("manual");
    expect(orderChannelOf({ type: "csv_feed", adapter: null, orderEmail: " " }, adapters)).toBe("manual");
    expect(orderChannelOf({ type: "manual", adapter: null, orderEmail: "a@example.com" }, adapters)).toBe("email");
  });

  it("erkennt, ob ein Katalog abrufbar ist", () => {
    expect(hasCatalogSource({ type: "csv_feed", adapter: null, feedUrl: "https://example.com/f.csv" }, adapters)).toBe(true);
    expect(hasCatalogSource({ type: "xml_feed", adapter: null, feedUrl: null }, adapters)).toBe(false);
    expect(hasCatalogSource({ type: "api", adapter: "acme", feedUrl: null }, adapters)).toBe(true);
    expect(hasCatalogSource({ type: "api", adapter: "email", feedUrl: null }, adapters)).toBe(false);
    expect(hasCatalogSource({ type: "manual", adapter: null, feedUrl: "https://example.com" }, adapters)).toBe(false);
  });
});

describe("Job- und Audit-Anzeige", () => {
  it("zeigt bei Mail-Jobs nur Vorlage, Empfaenger und Sprache - nie die Nutzdaten", () => {
    const summary = jobPayloadSummary("email.send", {
      to: "kunde@example.com",
      template: "password_reset",
      locale: "de",
      data: { url: "https://shop.example/reset?token=geheim" },
    });
    expect(summary).toEqual([
      { label: "Vorlage", value: "password_reset" },
      { label: "An", value: "kunde@example.com" },
      { label: "Sprache", value: "de" },
    ]);
    expect(JSON.stringify(summary)).not.toContain("geheim");
  });

  it("nennt bei anderen Jobs die betroffene Kennung", () => {
    expect(jobPayloadSummary("supplier.sync_feed", { supplierId: "s-1" })).toEqual([{ label: "Lieferant", value: "s-1" }]);
    expect(jobPayloadSummary("maintenance.cleanup", {})).toEqual([]);
    expect(jobPayloadSummary("invoice.issue", null)).toEqual([]);
    expect(jobPayloadSummary("invoice.issue", { orderId: 5 })).toEqual([]);
  });

  it("bereitet Audit-Daten auf", () => {
    expect(auditDataOf(null)).toBeNull();
    expect(auditDataOf({})).toBeNull();
    expect(auditDataOf(["a"])).toBeNull();
    expect(auditDataOf({ a: 1 })).toEqual({ a: 1 });
    expect(formatAuditData({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(formatAuditData({ text: "x".repeat(5000) })).toMatch(/gekürzt\)$/);
  });
});

describe("searchParams-Hilfen", () => {
  it("liest und begrenzt Parameter", () => {
    expect(param({ q: ["  a  ", "b"] }, "q")).toBe("a");
    expect(param({ q: "   " }, "q")).toBeUndefined();
    expect(param({ q: "x".repeat(500) }, "q")).toHaveLength(200);
    expect(enumParam({ s: "dead" }, "s", ["dead", "done"] as const)).toBe("dead");
    expect(enumParam({ s: "DROP TABLE" }, "s", ["dead", "done"] as const)).toBeUndefined();
    expect(pageParam({ page: "3" })).toBe(3);
    expect(pageParam({ page: "0" })).toBe(1);
    expect(pageParam({ page: "-2" })).toBe(1);
    expect(pageParam({ page: "1e9" })).toBe(1);
  });

  it("akzeptiert nur UUIDs und gueltige Tage", () => {
    const id = "3f2c1a54-9d0e-4c1b-8a77-0b1c2d3e4f50";
    expect(isUuid(id)).toBe(true);
    expect(uuidParam({ supplier: id }, "supplier")).toBe(id);
    expect(uuidParam({ supplier: "1 or 1=1" }, "supplier")).toBeUndefined();
    expect(dateParam({ from: "01.03.2026" }, "from", "start")).toBeUndefined();
    expect(dateParam({ from: "2026-02-31" }, "from", "start")).toBeUndefined();
  });

  it("rechnet Tagesgrenzen in der Zeitzone des Unternehmenssitzes (Europe/Rome), nicht in UTC", () => {
    // Winterzeit: UTC+1
    expect(dateParam({ from: "2026-03-01" }, "from", "start")?.toISOString()).toBe("2026-02-28T23:00:00.000Z");
    expect(dateParam({ to: "2026-03-01" }, "to", "end")?.toISOString()).toBe("2026-03-01T22:59:59.999Z");
    // Sommerzeit: UTC+2
    expect(dateParam({ from: "2026-07-01" }, "from", "start")?.toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(dateParam({ to: "2026-07-01" }, "to", "end")?.toISOString()).toBe("2026-07-01T21:59:59.999Z");
    // Ein Eintrag um 00:30 Ortszeit des Folgetags liegt ausserhalb; einer um 23:30 Ortszeit des Tages innerhalb.
    const end = dateParam({ to: "2026-03-01" }, "to", "end")!;
    expect(new Date("2026-03-01T23:30:00.000Z").getTime()).toBeGreaterThan(end.getTime());
    expect(new Date("2026-03-01T22:30:00.000Z").getTime()).toBeLessThanOrEqual(end.getTime());
    // Ein ganzer Tag: Ende des Tages + 1 ms = Beginn des Folgetags.
    expect(end.getTime() + 1).toBe(dateParam({ from: "2026-03-02" }, "from", "start")!.getTime());
  });

  it("baut Adressen ohne leere Werte und ohne Seite 1", () => {
    expect(buildHref("/admin/x", { q: "a b", status: undefined, page: 1 })).toBe("/admin/x?q=a+b");
    expect(buildHref("/admin/x", { tab: "emails", page: 2 })).toBe("/admin/x?tab=emails&page=2");
    expect(buildHref("/admin/x", {})).toBe("/admin/x");
  });
});

describe("purchaseOrderCancelReasonLabel", () => {
  it("uebersetzt technische Gruende des Lieferantenmoduls und laesst Freitext unveraendert", () => {
    expect(purchaseOrderCancelReasonLabel("order_cancelled")).toBe("Kundenbestellung wurde storniert");
    expect(purchaseOrderCancelReasonLabel("order_refunded")).toBe("Kundenbestellung wurde vollständig erstattet");
    expect(purchaseOrderCancelReasonLabel("order_delivered")).toBe("Kundenbestellung im Status „delivered“ geschlossen");
    expect(purchaseOrderCancelReasonLabel("Kunde hat storniert")).toBe("Kunde hat storniert");
    expect(purchaseOrderCancelReasonLabel("   ")).toBeNull();
    expect(purchaseOrderCancelReasonLabel(null)).toBeNull();
    expect(purchaseOrderCancelReasonLabel(undefined)).toBeNull();
  });
});

describe("opsErrorMessage", () => {
  it("uebersetzt Codes dieses Bereichs und haengt Details nur bei ausgewaehlten Codes an", () => {
    expect(opsErrorMessage("last_admin")).toMatch(/letzte Administrator/);
    expect(opsErrorMessage("supplier_code_taken", "Lieferantencode ACME ist bereits vergeben")).toBe("Dieser Lieferantencode ist bereits vergeben.");
    expect(opsErrorMessage("feed_sync_failed", "HTTP 500")).toBe("Der Abgleich ist fehlgeschlagen. (HTTP 500)");
    expect(opsErrorMessage("purchase_order_manual_only")).toMatch(/von Hand bestellen/);
  });

  it("faellt bei unbekannten Codes auf die Meldung des Moduls zurueck", () => {
    expect(opsErrorMessage("ganz_neu", "Etwas Bestimmtes ist passiert")).toBe("Etwas Bestimmtes ist passiert");
  });
});
