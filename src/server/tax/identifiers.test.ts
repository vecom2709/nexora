import { afterEach, describe, expect, it, vi } from "vitest";
import { isValidCodiceFiscale, isValidPartitaIva, parseVatNumber } from "./identifiers";
import { checkVatNumber, VIES_ENDPOINT } from "./vies";

describe("isValidPartitaIva", () => {
  it("akzeptiert Nummern mit korrekter Pruefziffer", () => {
    expect(isValidPartitaIva("12345678903")).toBe(true);
    expect(isValidPartitaIva("00488410010")).toBe(true);
    expect(isValidPartitaIva("IT 00488410010")).toBe(true);
    expect(isValidPartitaIva("00743110157")).toBe(true);
  });

  it("lehnt falsche Pruefziffer, Laenge und Zeichen ab", () => {
    expect(isValidPartitaIva("12345678901")).toBe(false);
    expect(isValidPartitaIva("00488410011")).toBe(false);
    expect(isValidPartitaIva("1234567890")).toBe(false);
    expect(isValidPartitaIva("123456789033")).toBe(false);
    expect(isValidPartitaIva("1234567890A")).toBe(false);
    expect(isValidPartitaIva("00000000000")).toBe(false);
    expect(isValidPartitaIva("")).toBe(false);
  });
});

describe("isValidCodiceFiscale", () => {
  it("akzeptiert 16-stellige Codes mit korrektem Kontrollzeichen", () => {
    expect(isValidCodiceFiscale("RSSMRA85T10A562S")).toBe(true);
    expect(isValidCodiceFiscale("rssmra85t10a562s")).toBe(true);
    expect(isValidCodiceFiscale("RSS MRA 85T10 A562 S")).toBe(true);
  });

  it("lehnt falsches Kontrollzeichen und falschen Aufbau ab", () => {
    expect(isValidCodiceFiscale("RSSMRA85T10A562T")).toBe(false);
    expect(isValidCodiceFiscale("RSSMRA85T10A562")).toBe(false);
    expect(isValidCodiceFiscale("RSSMRA85X10A562S")).toBe(false); // X ist kein Monatsbuchstabe
    expect(isValidCodiceFiscale("1SSMRA85T10A562S")).toBe(false);
    expect(isValidCodiceFiscale("")).toBe(false);
  });

  it("akzeptiert 11-stellige numerische Codes mit Pruefziffer", () => {
    expect(isValidCodiceFiscale("00488410010")).toBe(true);
    expect(isValidCodiceFiscale("00488410011")).toBe(false);
  });
});

describe("parseVatNumber", () => {
  it("bereinigt Trennzeichen und behandelt Griechenland als EL/GR", () => {
    expect(parseVatNumber("de 123.456-789")).toEqual({ country: "DE", viesCountryCode: "DE", number: "123456789", formatValid: true });
    expect(parseVatNumber("GR123456789")).toEqual({ country: "GR", viesCountryCode: "EL", number: "123456789", formatValid: true });
    expect(parseVatNumber("EL123456789")?.country).toBe("GR");
  });

  it("prueft das Format je Land", () => {
    const valid = ["ATU12345678", "BE0123456789", "NL123456789B01", "FRXX123456789", "ESX1234567X", "IE1234567WA", "IE1A23456B", "PL1234567890", "SE123456789001", "CY12345678X", "LT123456789012", "IT12345678903"];
    const invalid = ["AT12345678", "DE12345678", "NL123456789A01", "FRIO123456789", "IT12345678901", "PL123456789", "DK1234567", "LU123"];
    for (const v of valid) expect(parseVatNumber(v)?.formatValid, v).toBe(true);
    for (const v of invalid) expect(parseVatNumber(v)?.formatValid, v).toBe(false);
  });

  it("gibt null zurueck, wenn kein EU-Praefix vorliegt", () => {
    expect(parseVatNumber("CH123456789")).toBeNull();
    expect(parseVatNumber("123456789")).toBeNull();
    expect(parseVatNumber("")).toBeNull();
  });
});

describe("checkVatNumber (VIES)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(impl: (url: string, init: RequestInit) => Promise<Response>) {
    const mock = vi.fn(impl);
    vi.stubGlobal("fetch", mock);
    return mock;
  }
  const json = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

  it("sendet Land und Nummer getrennt und liefert Name/Anschrift", async () => {
    const mock = stubFetch(() => json({ countryCode: "DE", vatNumber: "123456789", valid: true, userError: "VALID", name: "Muster GmbH", address: "Hauptstr. 1\n10115 Berlin" }));
    const result = await checkVatNumber("DE 123456789");
    expect(result).toEqual({ valid: true, name: "Muster GmbH", address: "Hauptstr. 1, 10115 Berlin" });
    expect(mock).toHaveBeenCalledTimes(1);
    const [url, init] = mock.mock.calls[0]!;
    expect(url).toBe(VIES_ENDPOINT);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ countryCode: "DE", vatNumber: "123456789" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("schickt Griechenland als EL", async () => {
    const mock = stubFetch(() => json({ valid: true, name: "---", address: "---" }));
    expect(await checkVatNumber("GR123456789")).toEqual({ valid: true });
    expect(JSON.parse(String(mock.mock.calls[0]![1].body))).toEqual({ countryCode: "EL", vatNumber: "123456789" });
  });

  it("liefert valid=false, wenn VIES die Nummer nicht kennt", async () => {
    stubFetch(() => json({ valid: false, userError: "INVALID", name: "---", address: "---" }));
    expect(await checkVatNumber("DE123456789")).toEqual({ valid: false });
  });

  it("ruft VIES bei offensichtlich ungueltigem Format nicht auf", async () => {
    const mock = stubFetch(() => json({ valid: true }));
    expect(await checkVatNumber("DE12345")).toEqual({ valid: false });
    expect(await checkVatNumber("IT12345678901")).toEqual({ valid: false }); // Pruefziffer falsch
    expect(await checkVatNumber("CH123456789")).toEqual({ valid: false });
    expect(await checkVatNumber("")).toEqual({ valid: false });
    expect(mock).not.toHaveBeenCalled();
  });

  it("liefert valid=null bei Netz-, Zeit- und Dienstfehlern", async () => {
    stubFetch(() => Promise.reject(new TypeError("fetch failed")));
    expect(await checkVatNumber("DE123456789")).toEqual({ valid: null });
    stubFetch(() => Promise.reject(new DOMException("timeout", "TimeoutError")));
    expect(await checkVatNumber("DE123456789")).toEqual({ valid: null });
    stubFetch(() => json({ error: "down" }, 503));
    expect(await checkVatNumber("DE123456789")).toEqual({ valid: null });
    stubFetch(() => json({ valid: false, userError: "MS_UNAVAILABLE" }));
    expect(await checkVatNumber("DE123456789")).toEqual({ valid: null });
    stubFetch(() => json({ actionSucceed: false, errorWrappers: [{ error: "SERVICE_UNAVAILABLE" }] }));
    expect(await checkVatNumber("DE123456789")).toEqual({ valid: null });
    stubFetch(() => Promise.resolve(new Response("<html>", { status: 200 })));
    expect(await checkVatNumber("DE123456789")).toEqual({ valid: null });
  });

  it("bricht nach dem Zeitlimit ab", async () => {
    vi.useFakeTimers();
    try {
      const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
      stubFetch(() => json({ valid: true }));
      await checkVatNumber("DE123456789");
      expect(timeoutSpy).toHaveBeenCalledWith(8000);
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });
});

describe("validateVatNumber (Modulvertrag)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reicht an VIES durch und faengt Nicht-Strings ab", async () => {
    const { validateVatNumber } = await import("./index");
    const mock = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ valid: true, name: "ACME SRL", address: "---" }), { status: 200 })));
    vi.stubGlobal("fetch", mock);
    expect(await validateVatNumber("IT00488410010")).toEqual({ valid: true, name: "ACME SRL" });
    expect(await validateVatNumber(undefined as unknown as string)).toEqual({ valid: false });
    expect(mock).toHaveBeenCalledTimes(1);
  });
});
