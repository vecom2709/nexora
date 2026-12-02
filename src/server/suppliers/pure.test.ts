import { describe, expect, it } from "vitest";
import { detectDelimiter, mapParsedFeed, parseCsvRecords, parseXmlRecords } from "./feed/parse";
import { computeSalePriceCents, roundToCharmPrice } from "./feed/pricing";
import { decodeFeedBytes, isBlockedAddress } from "./net/safe-fetch";
import { buildTrackingUrl, carrierLabel, normalizeCarrier } from "./tracking";

describe("Preisbildung", () => {
  it("rundet kaufmaennisch auf ,90 bzw. ,99", () => {
    expect(roundToCharmPrice(1234)).toBe(1199);
    expect(roundToCharmPrice(1250)).toBe(1290);
    expect(roundToCharmPrice(1295)).toBe(1299);
    expect(roundToCharmPrice(1290)).toBe(1290);
    expect(roundToCharmPrice(1299)).toBe(1299);
    expect(roundToCharmPrice(1300)).toBe(1299);
    expect(roundToCharmPrice(95)).toBe(99);
    expect(roundToCharmPrice(10)).toBe(90);
  });

  it("bei gleichem Abstand gewinnt der hoehere Preis", () => {
    // 1244,5 gibt es nicht in Cent; 1144/1145: Abstand zu 1099 = 45/46, zu 1190 = 46/45
    expect(roundToCharmPrice(1144)).toBe(1099);
    expect(roundToCharmPrice(1145)).toBe(1190);
  });

  it("Einkaufspreis x (1 + Aufschlag), bei Bruttopreisen zuzueglich Umsatzsteuer", () => {
    // 10,00 + 50 % = 15,00 netto; + 22 % = 18,30 -> 17,99
    expect(computeSalePriceCents({ costCents: 1000, markupBp: 5000, pricesIncludeVat: true, vatRateBp: 2200 })).toBe(1799);
    // ohne Umsatzsteuer: 15,00 -> 14,99
    expect(computeSalePriceCents({ costCents: 1000, markupBp: 5000, pricesIncludeVat: false, vatRateBp: 2200 })).toBe(1499);
    // 6,00 + 50 % = 9,00; + 22 % = 10,98 -> 10,99
    expect(computeSalePriceCents({ costCents: 600, markupBp: 5000, pricesIncludeVat: true, vatRateBp: 2200 })).toBe(1099);
  });

  it("faellt durch die Rundung nie unter den Einstandspreis", () => {
    // 10,20 ohne Aufschlag, netto: Rundung ergaebe 9,99 -> naechster Schwellenpreis 10,90
    expect(computeSalePriceCents({ costCents: 1020, markupBp: 0, pricesIncludeVat: false, vatRateBp: 0 })).toBe(1090);
    // brutto: Einstand 10,20 * 1,22 = 12,44 -> 11,99 waere zu niedrig -> 12,90
    expect(computeSalePriceCents({ costCents: 1020, markupBp: 0, pricesIncludeVat: true, vatRateBp: 2200 })).toBe(1290);
  });

  it("lehnt ungueltige Eingaben ab", () => {
    expect(() => computeSalePriceCents({ costCents: 0, markupBp: 100, pricesIncludeVat: true, vatRateBp: 2200 })).toThrow();
    expect(() => computeSalePriceCents({ costCents: 10.5, markupBp: 100, pricesIncludeVat: true, vatRateBp: 2200 })).toThrow();
    expect(() => computeSalePriceCents({ costCents: 100, markupBp: -1, pricesIncludeVat: true, vatRateBp: 2200 })).toThrow();
  });
});

describe("CSV lesen", () => {
  it("erkennt das Trennzeichen", () => {
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";");
    expect(detectDelimiter("a,b,c\n1,2,3")).toBe(",");
    expect(detectDelimiter("a\tb\tc\n1\t2\t3")).toBe("\t");
    expect(detectDelimiter('"x;y;z",b,c')).toBe(",");
    expect(detectDelimiter("﻿sku;name")).toBe(";");
  });

  it("entfernt das BOM, liefert Zeilennummern und meldet Zeilen mit falscher Spaltenzahl", () => {
    const parsed = parseCsvRecords('﻿sku;name;qty\r\nA;"Tisch; rund";3\r\n\r\nB;zu kurz\r\nC;Stuhl;1\r\n');
    expect(parsed.columns).toEqual(["sku", "name", "qty"]);
    expect(parsed.records).toHaveLength(3);
    expect(parsed.records[0]).toEqual({ line: 2, values: { sku: "A", name: "Tisch; rund", qty: "3" } });
    expect(parsed.records[1]?.line).toBe(4);
    expect(parsed.records[1]?.error).toMatch(/Spaltenanzahl/);
    expect(parsed.records[2]?.values.sku).toBe("C");
  });

  it("akzeptiert ein vorgegebenes Trennzeichen (auch als \\t geschrieben)", () => {
    const parsed = parseCsvRecords("sku\tname\nA\tTisch, rund", "\\t");
    expect(parsed.records[0]?.values).toEqual({ sku: "A", name: "Tisch, rund" });
  });

  it("mappt Felder, Dezimalpreise und Bestand; fehlerhafte Zeilen werden gemeldet", () => {
    const parsed = parseCsvRecords("SKU,Preis,Lager,Bild\nA,\"12,50\",7,https://x.example/a.jpg\nB,abc,1,\n,5,1,\nD,3.20,-4,ftp://x/a.jpg\n");
    const result = mapParsedFeed(parsed, { fields: { supplierSku: "sku", costDecimal: "Preis", stock: "Lager", imageUrl: "Bild" } });
    const [a, b, c, d] = result.rows;
    expect(a).toMatchObject({ ok: true, item: { supplierSku: "A", costCents: 1250, stock: 7, imageUrl: "https://x.example/a.jpg" } });
    expect(b).toMatchObject({ ok: false, supplierSku: null });
    expect(b && !b.ok ? b.error : "").toMatch(/Einkaufspreis/);
    expect(c && !c.ok ? c.error : "").toMatch(/SKU fehlt/);
    // negativer Bestand zaehlt als 0, nicht-http-Bild wird verworfen
    expect(d).toMatchObject({ ok: true, item: { costCents: 320, stock: 0, imageUrl: null } });
  });
});

describe("XML lesen", () => {
  const xml = `<?xml version="1.0"?>
    <catalog><products>
      <product id="X-1"><name>Sedia &amp; Co</name><price currency="EUR">1250</price><stock><qty>3</qty></stock><img>https://a/1.jpg</img><img>https://a/2.jpg</img></product>
      <product id="X-2"><name><![CDATA[Tavolo <grande>]]></name><price currency="EUR">9900</price><stock><qty>0</qty></stock></product>
    </products></catalog>`;

  it("liest Knoten unter itemPath als flache Datensaetze", () => {
    const parsed = parseXmlRecords(xml, "catalog.products.product");
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[0]?.values).toMatchObject({
      "@id": "X-1",
      name: "Sedia & Co",
      price: "1250",
      "price.@currency": "EUR",
      "stock.qty": "3",
      img: "https://a/1.jpg",
      "img.2": "https://a/2.jpg",
    });
    expect(parsed.records[1]?.values.name).toBe("Tavolo <grande>");
    expect(parsed.columns).toContain("stock.qty");
  });

  it("erkennt den Artikel-Pfad automatisch", () => {
    expect(parseXmlRecords(xml).itemPath).toBe("catalog.products.product");
  });

  it("meldet nicht wohlgeformtes XML", () => {
    expect(() => parseXmlRecords("<a><b></a>", "a.b")).toThrowError(/XML/);
  });
});

describe("SSRF-Adresspruefung", () => {
  it("lehnt private, Loopback-, Link-Local- und Metadaten-Adressen ab", () => {
    for (const ip of [
      "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
      "::1", "::", "fe80::1", "fc00::1", "fd00:ec2::254", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "64:ff9b::a00:1", "2002:c0a8:101::1", "ff02::1",
      "fe80::1%eth0", "kein-ip",
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
  });

  it("laesst oeffentliche Adressen zu", () => {
    for (const ip of ["8.8.8.8", "93.184.216.34", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "2a00:1450:4001:81b::200e"]) {
      expect(isBlockedAddress(ip), ip).toBe(false);
    }
  });
});

describe("Zeichensatz", () => {
  it("dekodiert UTF-8, Header-Charset und faellt auf Windows-1252 zurueck", () => {
    expect(decodeFeedBytes(new TextEncoder().encode("Größe"), null)).toBe("Größe");
    const latin = Uint8Array.from([0x47, 0x72, 0xf6, 0xdf, 0x65]);
    expect(decodeFeedBytes(latin, "text/csv; charset=ISO-8859-1")).toBe("Größe");
    expect(decodeFeedBytes(latin, "text/csv")).toBe("Größe");
  });
});

describe("Tracking-URLs", () => {
  it("erkennt gaengige Paketdienste aus freier Schreibweise", () => {
    expect(normalizeCarrier("DHL Express")).toBe("dhl");
    expect(normalizeCarrier("Bartolini")).toBe("brt");
    expect(normalizeCarrier("BRT S.p.A.")).toBe("brt");
    expect(normalizeCarrier("Poste Italiane")).toBe("poste_italiane");
    expect(normalizeCarrier("SDA Express Courier")).toBe("sda");
    expect(normalizeCarrier("gls italy")).toBe("gls");
    expect(normalizeCarrier("Fed-Ex")).toBe("fedex");
    expect(normalizeCarrier("Unbekannt Logistik")).toBeNull();
    expect(carrierLabel("bartolini")).toBe("BRT");
    expect(carrierLabel("Unbekannt Logistik")).toBe("Unbekannt Logistik");
  });

  it("baut fuer alle unterstuetzten Paketdienste eine URL mit der Sendungsnummer", () => {
    for (const carrier of ["DHL", "GLS", "BRT", "DPD", "UPS", "Poste Italiane", "SDA", "FedEx", "TNT"]) {
      const url = buildTrackingUrl(carrier, "AB 123/456");
      expect(url, carrier).toMatch(/^https:\/\//);
      expect(url, carrier).toContain("AB123%2F456");
    }
    expect(buildTrackingUrl("UPS", "1Z999AA10123456784")).toBe("https://www.ups.com/track?tracknum=1Z999AA10123456784");
    expect(buildTrackingUrl("Unbekannt", "123")).toBeNull();
    expect(buildTrackingUrl("DHL", "")).toBeNull();
    expect(buildTrackingUrl(null, "123")).toBeNull();
  });
});
