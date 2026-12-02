import { crc32 as zlibCrc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ZipError, assertSafeEntryName, buildZip, crc32, dosDateTime, readZip } from "./zip";

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe("crc32", () => {
  it("liefert die bekannten Pruefwerte", () => {
    expect(crc32(utf8("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
    expect(crc32(utf8("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
  });

  it("stimmt mit der Implementierung von zlib ueberein", () => {
    const data = new Uint8Array(70_000);
    let seed = 12345;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      data[i] = seed & 0xff;
    }
    expect(crc32(data)).toBe(zlibCrc32(data));
    const xml = utf8('<FatturaElettronica versione="FPR12">àèìòù €</FatturaElettronica>');
    expect(crc32(xml)).toBe(zlibCrc32(xml));
  });
});

describe("dosDateTime", () => {
  it("kodiert Datum und Zeit im MS-DOS-Format", () => {
    const stamp = dosDateTime(new Date(Date.UTC(2026, 10, 30, 13, 45, 58)));
    expect(stamp.date).toBe(((2026 - 1980) << 9) | (11 << 5) | 30);
    expect(stamp.time).toBe((13 << 11) | (45 << 5) | 29);
  });

  it("begrenzt Daten vor 1980 auf den 01.01.1980", () => {
    expect(dosDateTime(new Date(Date.UTC(1970, 5, 5, 5, 5, 5)))).toEqual({ date: (1 << 5) | 1, time: 0 });
  });
});

describe("buildZip", () => {
  const stamp = new Date(Date.UTC(2026, 10, 30, 10, 0, 0));

  it("schreibt Signaturen, Zaehler und Offsets nach Spezifikation", () => {
    const data = utf8("<a/>");
    const fileName = "IT01234567890_00001.xml";
    const zip = buildZip([{ name: fileName, data }], stamp);
    const view = new DataView(zip.buffer);
    const nameLength = fileName.length;

    // Local File Header
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(4, true)).toBe(10);
    expect(view.getUint16(6, true)).toBe(0x0800);
    expect(view.getUint16(8, true)).toBe(0);
    expect(view.getUint32(14, true)).toBe(zlibCrc32(data));
    expect(view.getUint32(18, true)).toBe(data.length);
    expect(view.getUint32(22, true)).toBe(data.length);
    expect(view.getUint16(26, true)).toBe(nameLength);
    expect(view.getUint16(28, true)).toBe(0);
    expect(text(zip.subarray(30, 30 + nameLength))).toBe(fileName);
    expect(text(zip.subarray(30 + nameLength, 30 + nameLength + data.length))).toBe("<a/>");

    // Central Directory direkt hinter den Daten
    const central = 30 + nameLength + data.length;
    expect(view.getUint32(central, true)).toBe(0x02014b50);
    expect(view.getUint16(central + 10, true)).toBe(0);
    expect(view.getUint32(central + 16, true)).toBe(zlibCrc32(data));
    expect(view.getUint32(central + 42, true)).toBe(0);

    // End of Central Directory: letzter Block, 22 Byte, ohne Kommentar
    const end = zip.length - 22;
    expect(end).toBe(central + 46 + nameLength);
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 8, true)).toBe(1);
    expect(view.getUint16(end + 10, true)).toBe(1);
    expect(view.getUint32(end + 12, true)).toBe(46 + nameLength);
    expect(view.getUint32(end + 16, true)).toBe(central);
    expect(view.getUint16(end + 20, true)).toBe(0);
  });

  it("laesst sich wieder einlesen: Namen, Inhalte und CRC stimmen", () => {
    const files = [
      {
        name: "IT01234567890_00001.xml",
        data: utf8('<?xml version="1.0" encoding="UTF-8"?><p:FatturaElettronica>Società à r.l. – 12,50 €</p:FatturaElettronica>'),
      },
      { name: "IT01234567890_00002.xml", data: utf8("<leer/>") },
      { name: "unterordner/Übersicht größer.txt", data: utf8("äöü ß 日本語") },
      { name: "leer.bin", data: new Uint8Array(0) },
      { name: "binaer.bin", data: Uint8Array.from({ length: 4096 }, (_, i) => (i * 31) & 0xff) },
    ];
    const zip = buildZip(files, stamp);
    const read = readZip(zip);
    expect(read.map((e) => e.name)).toEqual(files.map((f) => f.name));
    read.forEach((entry, index) => {
      const original = files[index];
      if (!original) throw new Error("Eintrag fehlt");
      expect(Array.from(entry.data)).toEqual(Array.from(original.data));
      expect(entry.crc32).toBe(zlibCrc32(original.data));
      expect(entry.method).toBe(0);
      expect(entry.utf8).toBe(true);
    });
    const firstEntry = read[0];
    expect(firstEntry ? text(firstEntry.data) : "").toContain("Società à r.l. – 12,50 €");
  });

  it("liest auch aus einer Teilansicht eines groesseren Puffers", () => {
    const zip = buildZip([{ name: "a.xml", data: utf8("<a/>") }], stamp);
    const padded = new Uint8Array(zip.length + 16);
    padded.set(zip, 8);
    expect(readZip(padded.subarray(8, 8 + zip.length)).map((e) => e.name)).toEqual(["a.xml"]);
  });

  it("erzeugt ein gueltiges leeres Archiv", () => {
    const zip = buildZip([], stamp);
    expect(zip.length).toBe(22);
    expect(readZip(zip)).toEqual([]);
  });

  it("ist bei gleichem Zeitstempel deterministisch", () => {
    const entries = [{ name: "a.xml", data: utf8("<a/>") }];
    expect(Array.from(buildZip(entries, stamp))).toEqual(Array.from(buildZip(entries, stamp)));
  });

  it("weist doppelte und unsichere Namen ab", () => {
    const data = utf8("x");
    expect(() =>
      buildZip([
        { name: "a.xml", data },
        { name: "a.xml", data },
      ]),
    ).toThrow(ZipError);
    for (const name of ["", "/etc/passwd", "../a.xml", "a/../b.xml", "a\\b.xml", "C:/a.xml", "a//b.xml", "ordner/", "a\u0000.xml", "./a.xml"]) {
      expect(() => assertSafeEntryName(name), JSON.stringify(name)).toThrow(ZipError);
    }
    expect(() => assertSafeEntryName("ordner/datei.xml")).not.toThrow();
  });
});

describe("readZip", () => {
  it("erkennt beschaedigte Daten an der CRC", () => {
    const zip = buildZip([{ name: "a.xml", data: utf8("<FatturaElettronica/>") }]);
    const broken = zip.slice();
    const index = 30 + "a.xml".length + 3;
    broken[index] = (broken[index] ?? 0) ^ 0xff;
    expect(() => readZip(broken)).toThrow(/CRC-32/);
  });

  it("weist Daten ab, die kein Archiv sind", () => {
    expect(() => readZip(utf8("kein zip"))).toThrow(ZipError);
    expect(() => readZip(new Uint8Array(64))).toThrow(ZipError);
  });

  it("weist ein abgeschnittenes Archiv ab", () => {
    const zip = buildZip([{ name: "a.xml", data: utf8("<a/>") }]);
    expect(() => readZip(zip.subarray(0, zip.length - 5))).toThrow(ZipError);
  });
});
