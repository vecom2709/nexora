import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/accounting", () => ({
  listInvoices: vi.fn(),
  exportFatturapaZipEntries: vi.fn(),
}));

import { exportFatturapaZipEntries, listInvoices } from "@/server/accounting";
import { archiveName, buildFatturapaZip, pendingFatturapaFiles, zipEntriesFor } from "./fatturapa-export";
import { readZip } from "./zip";

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe("archiveName", () => {
  it("entfernt Pfadanteile und unzulaessige Zeichen", () => {
    expect(archiveName("IT01234567890_0000A.xml")).toBe("IT01234567890_0000A.xml");
    expect(archiveName("../../etc/IT1_00001.xml")).toBe("IT1_00001.xml");
    expect(archiveName("C:\\temp\\IT1 00002.xml")).toBe("IT1_00002.xml");
    expect(archiveName("..")).toBe("fattura.xml");
    expect(archiveName("")).toBe("fattura.xml");
  });
});

describe("zipEntriesFor / buildFatturapaZip", () => {
  it("vergibt eindeutige Namen und behaelt jede Datei", () => {
    const files = [
      { invoiceId: "a", filename: "IT1_00001.xml", xml: "<a/>" },
      { invoiceId: "b", filename: "IT1_00001.xml", xml: "<b/>" },
      { invoiceId: "c", filename: "it1_00001.XML", xml: "<c/>" },
    ];
    const { entries, names } = zipEntriesFor(files);
    expect(entries.map((e) => e.name)).toEqual(["IT1_00001.xml", "IT1_00001-2.xml", "it1_00001-3.XML"]);
    expect(new Set(entries.map((e) => e.name.toLowerCase())).size).toBe(3);
    expect(names.get("b")).toBe("IT1_00001-2.xml");
  });

  it("erzeugt ein Archiv, dessen Inhalt dem XML entspricht", () => {
    const xml = '<?xml version="1.0" encoding="UTF-8"?><p:FatturaElettronica versione="FPR12">Caffè – 2,00 €</p:FatturaElettronica>';
    const { zip, names } = buildFatturapaZip(
      [
        { invoiceId: "a", filename: "IT01234567890_00001.xml", xml },
        { invoiceId: "b", filename: "IT01234567890_00002.xml", xml: "<zwei/>" },
      ],
      new Date(Date.UTC(2026, 10, 30)),
    );
    const read = readZip(zip);
    expect(read.map((e) => e.name)).toEqual(["IT01234567890_00001.xml", "IT01234567890_00002.xml"]);
    expect(text(read[0]?.data ?? new Uint8Array())).toBe(xml);
    expect(names.size).toBe(2);
  });
});

describe("pendingFatturapaFiles", () => {
  it("liefert nur Dateien, deren Dokument noch ausstehend ist, und blaettert durch alle Seiten", async () => {
    const pendingIds = Array.from({ length: 250 }, (_, i) => `p${i}`);
    vi.mocked(listInvoices).mockImplementation(async (_filter, pagination) => {
      const page = pagination?.page ?? 1;
      const pageSize = pagination?.pageSize ?? 50;
      const items = pendingIds.slice((page - 1) * pageSize, page * pageSize).map((id) => ({ id }));
      return { items, total: pendingIds.length, page, pageSize } as unknown as Awaited<ReturnType<typeof listInvoices>>;
    });
    vi.mocked(exportFatturapaZipEntries).mockResolvedValue([
      { invoiceId: "p0", filename: "IT1_00001.xml", xml: "<a/>" },
      { invoiceId: "exported-1", filename: "IT1_00002.xml", xml: "<b/>" },
      { invoiceId: "p249", filename: "IT1_00003.xml", xml: "<c/>" },
    ]);

    const from = new Date("2026-01-01T12:00:00Z");
    const to = new Date("2026-03-31T12:00:00Z");
    const files = await pendingFatturapaFiles(from, to);
    expect(files.map((f) => f.invoiceId)).toEqual(["p0", "p249"]);
    expect(vi.mocked(listInvoices)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(listInvoices).mock.calls[0]?.[0]).toMatchObject({ sdiStatus: "pending", from, to });
  });
});
