import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { orders, vatRates, type AddressSnapshot } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { EU_COUNTRIES } from "@/lib/countries";
import { vatOnNet } from "@/lib/money";
import { DomainError, type TaxCalculationInput } from "@/server/contracts";
import { updateSettings } from "@/server/settings";
import { calculateTax, getCrossBorderB2cTurnoverCents, getVatRate, listVatRates, seedVatRates, upsertVatRate } from "./index";
import { builtinVatRateRows, EU_VAT_RATE_TABLE } from "./rates-data";

const AT = new Date("2026-06-15T10:00:00Z");

function address(country: string): AddressSnapshot {
  return { name: "Test Kunde", line1: "Via Roma 1", postalCode: "00100", city: "Roma", country };
}

let orderSeq = 0;
async function insertOrder(over: Partial<typeof orders.$inferInsert> & { country?: string } = {}): Promise<void> {
  const { country = "DE", ...rest } = over;
  const db = await getDb();
  orderSeq += 1;
  await db.insert(orders).values({
    number: `O-TEST-${orderSeq}`,
    email: "kunde@example.com",
    status: "paid",
    customerType: "b2c",
    billingAddress: address(country),
    shippingAddress: address(country),
    itemsNetCents: 10_000,
    shippingNetCents: 500,
    discountNetCents: 0,
    taxCents: 0,
    totalCents: 10_500,
    taxCountry: "IT",
    taxRegime: "forfettario",
    taxTreatment: "forfettario_no_vat",
    accessTokenHash: `hash-${orderSeq}`,
    termsAcceptedAt: new Date("2026-03-01T10:00:00Z"),
    paidAt: new Date("2026-03-01T10:05:00Z"),
    ...rest,
  });
}

function input(over: Partial<TaxCalculationInput> = {}): TaxCalculationInput {
  return {
    lines: [{ ref: "a", vatClass: "standard", amountCents: 12_200 }],
    shipToCountry: "IT",
    customerType: "b2c",
    at: AT,
    ...over,
  };
}

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
}

beforeEach(async () => {
  await createTestDb();
});
afterAll(async () => {
  await closeDb();
});

describe("Satztabelle", () => {
  it("enthaelt alle 27 EU-Staaten mit Normalsatz ab 2024-01-01", () => {
    expect(Object.keys(EU_VAT_RATE_TABLE).sort()).toEqual([...EU_COUNTRIES].sort());
    for (const country of EU_COUNTRIES) {
      const first = EU_VAT_RATE_TABLE[country][0];
      expect(first?.from).toBe("2024-01-01");
      expect(first?.standard).toBeGreaterThanOrEqual(1700);
      expect(first?.standard).toBeLessThanOrEqual(2700);
    }
  });

  it("hat eindeutige Schluessel (Land, Klasse, Datum)", () => {
    const keys = builtinVatRateRows().map((r) => `${r.country}/${r.vatClass}/${r.validFrom}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("seedVatRates / getVatRate", () => {
  it("ist idempotent und ueberschreibt gepflegte Saetze nicht", async () => {
    await seedVatRates();
    const count = (await listVatRates()).length;
    expect(count).toBe(builtinVatRateRows().length);
    await upsertVatRate({ country: "DE", vatClass: "standard", rateBp: 2000, validFrom: "2024-01-01" });
    await seedVatRates();
    expect((await listVatRates()).length).toBe(count);
    expect(await getVatRate("DE", "standard", AT)).toBe(2000);
  });

  it("liefert den juengsten Satz mit validFrom <= Stichtag", async () => {
    await seedVatRates();
    expect(await getVatRate("EE", "standard", new Date("2025-06-30T10:00:00Z"))).toBe(2200);
    expect(await getVatRate("EE", "standard", new Date("2025-07-01T10:00:00Z"))).toBe(2400);
    expect(await getVatRate("FI", "standard", new Date("2024-08-31T10:00:00Z"))).toBe(2400);
    expect(await getVatRate("FI", "standard", new Date("2024-09-01T10:00:00Z"))).toBe(2550);
    expect(await getVatRate("SK", "standard", new Date("2024-12-31T10:00:00Z"))).toBe(2000);
    expect(await getVatRate("SK", "standard", new Date("2025-01-01T10:00:00Z"))).toBe(2300);
    expect(await getVatRate("RO", "standard", new Date("2025-07-31T10:00:00Z"))).toBe(1900);
    expect(await getVatRate("RO", "standard", new Date("2025-08-01T10:00:00Z"))).toBe(2100);
    expect(await getVatRate("IT", "standard", AT)).toBe(2200);
  });

  it("wechselt den Satz um Mitternacht italienischer Zeit", async () => {
    // 2025-06-30 22:30 UTC ist in Rom bereits der 1. Juli.
    expect(await getVatRate("EE", "standard", new Date("2025-06-30T21:30:00Z"))).toBe(2200);
    expect(await getVatRate("EE", "standard", new Date("2025-06-30T22:30:00Z"))).toBe(2400);
  });

  it("faellt bei fehlender Klasse auf die naechsthoehere zurueck; zero ist 0", async () => {
    await seedVatRates();
    expect(await getVatRate("IT", "super_reduced", AT)).toBe(400);
    expect(await getVatRate("IT", "reduced", AT)).toBe(1000);
    expect(await getVatRate("DE", "super_reduced", AT)).toBe(700);
    expect(await getVatRate("DK", "reduced", AT)).toBe(2500);
    expect(await getVatRate("DK", "super_reduced", AT)).toBe(2500);
    expect(await getVatRate("DE", "zero", AT)).toBe(0);
  });

  it("nutzt die eingebaute Tabelle, solange vat_rates leer ist", async () => {
    expect(await listVatRates()).toEqual([]);
    expect(await getVatRate("FR", "standard", AT)).toBe(2000);
    expect(await getVatRate("FR", "super_reduced", AT)).toBe(210);
    expect(await getVatRate("EL", "standard", AT)).toBe(2400);
  });

  it("wirft vat_rate_missing, wenn die Tabelle gepflegt ist, aber kein Satz passt", async () => {
    await upsertVatRate({ country: "IT", vatClass: "standard", rateBp: 2200, validFrom: "2024-01-01" });
    await expectDomainError(getVatRate("DE", "standard", AT), "vat_rate_missing");
    await expectDomainError(getVatRate("IT", "standard", new Date("2023-06-01T10:00:00Z")), "vat_rate_missing");
  });

  it("upsertVatRate aendert bestehende Zeilen und prueft Eingaben", async () => {
    await upsertVatRate({ country: "de", vatClass: "standard", rateBp: 1900, validFrom: "2024-01-01" });
    await upsertVatRate({ country: "DE", vatClass: "standard", rateBp: 2100, validFrom: "2027-01-01" });
    await upsertVatRate({ country: "DE", vatClass: "standard", rateBp: 2000, validFrom: "2027-01-01" });
    expect(await listVatRates({ country: "DE" })).toEqual([
      { country: "DE", vatClass: "standard", rateBp: 2000, validFrom: "2027-01-01" },
      { country: "DE", vatClass: "standard", rateBp: 1900, validFrom: "2024-01-01" },
    ]);
    expect(await getVatRate("DE", "standard", AT)).toBe(1900);
    expect(await getVatRate("DE", "standard", new Date("2027-02-01T10:00:00Z"))).toBe(2000);
    await expectDomainError(upsertVatRate({ country: "CH", vatClass: "standard", rateBp: 810, validFrom: "2024-01-01" }), "country_not_supported");
    await expectDomainError(upsertVatRate({ country: "DE", vatClass: "standard", rateBp: 19.5, validFrom: "2024-01-01" }), "invalid_input");
    await expectDomainError(upsertVatRate({ country: "DE", vatClass: "standard", rateBp: 1900, validFrom: "2024-02-30" }), "invalid_input");
    await expectDomainError(upsertVatRate({ country: "DE", vatClass: "zero", rateBp: 500, validFrom: "2024-01-01" }), "invalid_input");
  });
});

describe("getCrossBorderB2cTurnoverCents", () => {
  it("summiert nur bezahlte EU-B2C-Bestellungen ausserhalb Italiens im Kalenderjahr", async () => {
    await insertOrder(); // 10.500
    await insertOrder({ status: "shipped", itemsNetCents: 20_000, shippingNetCents: 0, discountNetCents: 1_000 }); // 19.000
    await insertOrder({ status: "partially_refunded", country: "FR", itemsNetCents: 3_000, shippingNetCents: 0 }); // 3.000
    await insertOrder({ status: "processing", country: "at", itemsNetCents: 100, shippingNetCents: 0 }); // 100
    await insertOrder({ status: "delivered", itemsNetCents: 1, shippingNetCents: 0 }); // 1
    // Nicht mitzuzaehlen:
    await insertOrder({ country: "IT" });
    await insertOrder({ customerType: "b2b", vatNumber: "DE123456789", vatNumberValidated: true, taxTreatment: "reverse_charge", taxCountry: "DE" });
    await insertOrder({ status: "pending_payment", paidAt: null });
    await insertOrder({ status: "cancelled" });
    await insertOrder({ status: "refunded" });
    await insertOrder({ paidAt: new Date("2025-12-31T22:59:59Z") }); // Rom: noch 2025
    await insertOrder({ paidAt: new Date("2026-12-31T23:00:00Z") }); // Rom: schon 2027

    expect(await getCrossBorderB2cTurnoverCents(2026)).toBe(10_500 + 19_000 + 3_000 + 100 + 1);
    expect(await getCrossBorderB2cTurnoverCents(2025)).toBe(10_500);
    expect(await getCrossBorderB2cTurnoverCents(2027)).toBe(10_500);
    expect(await getCrossBorderB2cTurnoverCents(2024)).toBe(0);
  });

  it("zaehlt Geschaeftskunden ohne gueltige USt-IdNr. mit (wie Fernverkauf besteuert), reverse_charge nicht", async () => {
    // B2B ohne gepruefte Nummer: nach Lieferland besteuert, zaehlt zur Schwelle.
    await insertOrder({ customerType: "b2b", vatNumber: "DE123456789", vatNumberValidated: false, taxTreatment: "domestic", itemsNetCents: 1_000, shippingNetCents: 0 });
    await insertOrder({ customerType: "b2b", vatNumber: "DE123456789", vatNumberValidated: false, taxTreatment: "oss", taxCountry: "DE", itemsNetCents: 2_000, shippingNetCents: 0 });
    await insertOrder({ customerType: "b2b", vatNumber: null, taxTreatment: "forfettario_no_vat", itemsNetCents: 4_000, shippingNetCents: 0 });
    await insertOrder({ customerType: "b2b", vatNumber: "FR12345678901", vatNumberValidated: false, taxTreatment: "forfettario_oss", taxCountry: "FR", country: "FR", itemsNetCents: 8_000, shippingNetCents: 0 });
    // B2B mit gepruefter Nummer (innergemeinschaftliche Lieferung): kein Fernverkauf.
    await insertOrder({ customerType: "b2b", vatNumber: "DE123456789", vatNumberValidated: true, taxTreatment: "reverse_charge", taxCountry: "DE", itemsNetCents: 100_000, shippingNetCents: 0 });
    // Auch ein (fehlerhaft) als b2c gespeicherter reverse_charge-Datensatz zaehlt nicht; Inland nie.
    await insertOrder({ customerType: "b2c", taxTreatment: "reverse_charge", taxCountry: "DE", itemsNetCents: 50_000, shippingNetCents: 0 });
    await insertOrder({ customerType: "b2b", country: "IT", taxTreatment: "domestic", itemsNetCents: 70_000, shippingNetCents: 0 });

    expect(await getCrossBorderB2cTurnoverCents(2026)).toBe(1_000 + 2_000 + 4_000 + 8_000);
  });

  it("Schwelle: B2B-Bestellungen ohne gueltige Nummer loesen das Bestimmungslandprinzip aus", async () => {
    await seedVatRates();
    await updateSettings({ tax: { regime: "ordinario", ossRegistered: false, pricesIncludeVat: true, ossThresholdCents: 15_000 } });
    // 10.500 (b2b, wie Verbraucher besteuert) + 10.000 (diese Lieferung) > 15.000 -> oss.
    await insertOrder({ customerType: "b2b", vatNumber: "DE123456789", vatNumberValidated: false, taxTreatment: "domestic", taxRegime: "ordinario" });
    const r = await calculateTax(input({ shipToCountry: "DE" }));
    expect(r).toMatchObject({ treatment: "oss", taxCountry: "DE" });
    expect(r.lines[0]?.rateBp).toBe(1900);
  });
});

describe("calculateTax - ordinario", () => {
  beforeEach(async () => {
    await seedVatRates();
    await updateSettings({ tax: { regime: "ordinario", ossRegistered: false, pricesIncludeVat: true } });
  });

  it("Italien: domestic mit IT-Satz, netto aus brutto", async () => {
    const r = await calculateTax(input());
    expect(r).toMatchObject({ regime: "ordinario", treatment: "domestic", taxCountry: "IT", netCents: 10_000, vatCents: 2_200, grossCents: 12_200 });
    expect(r.lines).toEqual([{ ref: "a", rateBp: 2200, netCents: 10_000, vatCents: 2_200, grossCents: 12_200 }]);
    expect(r.breakdown).toEqual([{ rateBp: 2200, netCents: 10_000, vatCents: 2_200, grossCents: 12_200 }]);
  });

  it("EU-B2C unter der Schwelle ohne OSS: domestic mit IT-Satz", async () => {
    const r = await calculateTax(input({ shipToCountry: "DE" }));
    expect(r).toMatchObject({ treatment: "domestic", taxCountry: "IT", vatCents: 2_200 });
    expect(r.lines[0]?.rateBp).toBe(2200);
  });

  it("EU-B2C mit OSS-Registrierung: Satz des Bestimmungslands, Endpreis bleibt gleich", async () => {
    await updateSettings({ tax: { ossRegistered: true } });
    const r = await calculateTax(input({ shipToCountry: "DE" }));
    expect(r).toMatchObject({ treatment: "oss", taxCountry: "DE", grossCents: 12_200 });
    // 12200 / 1,19 = 10252,10 -> 10252
    expect(r.lines[0]).toEqual({ ref: "a", rateBp: 1900, netCents: 10_252, vatCents: 1_948, grossCents: 12_200 });
  });

  it("Schwelle: oss, sobald das laufende Jahr einschliesslich dieser Lieferung die Schwelle ueberschreitet", async () => {
    await updateSettings({ tax: { ossThresholdCents: 21_000 } });
    // Die Testbestellung hat 10.000 netto (12.200 brutto zum IT-Satz). 0 + 10.000 <= 21.000 -> domestic.
    expect((await calculateTax(input({ shipToCountry: "FR" }))).treatment).toBe("domestic");
    await insertOrder(); // Umsatz 10.500; 10.500 + 10.000 = 20.500 <= 21.000
    expect((await calculateTax(input({ shipToCountry: "FR" }))).treatment).toBe("domestic");
    await insertOrder({ itemsNetCents: 500, shippingNetCents: 0 }); // Umsatz 11.000; genau 21.000 = Schwelle, nicht ueberschritten
    expect((await calculateTax(input({ shipToCountry: "FR" }))).treatment).toBe("domestic");
    // Die Lieferung, mit der die Schwelle ueberschritten wird, faellt bereits unter das Bestimmungslandprinzip (Art. 59c Abs. 2).
    const edge = await calculateTax(input({ shipToCountry: "FR", lines: [{ ref: "a", vatClass: "standard", amountCents: 12_201 }] })); // netto 10.001
    expect(edge).toMatchObject({ treatment: "oss", taxCountry: "FR" });
    expect(edge.lines[0]?.rateBp).toBe(2000);
    await insertOrder({ itemsNetCents: 1, shippingNetCents: 0 }); // Umsatz 11.001; + 10.000 > 21.000
    const r = await calculateTax(input({ shipToCountry: "FR" }));
    expect(r).toMatchObject({ treatment: "oss", taxCountry: "FR" });
    expect(r.lines[0]?.rateBp).toBe(2000);
    // Lieferung nach Italien bleibt domestic.
    expect((await calculateTax(input())).treatment).toBe("domestic");
    // Im Folgejahr zaehlt 2026 als Vorjahr: 11.001 <= 21.000 -> wieder domestic.
    expect((await calculateTax(input({ shipToCountry: "FR", at: new Date("2027-02-01T10:00:00Z") }))).treatment).toBe("domestic");
  });

  it("Schwelle: Vorjahr ueber der Schwelle -> oss im gesamten Folgejahr, auch ohne Umsatz im laufenden Jahr", async () => {
    await updateSettings({ tax: { ossThresholdCents: 21_000 } });
    await insertOrder({ itemsNetCents: 21_001, shippingNetCents: 0 }); // 2026: 21.001 > 21.000
    const r = await calculateTax(input({ shipToCountry: "DE", at: new Date("2027-01-10T10:00:00Z") }));
    expect(r).toMatchObject({ treatment: "oss", taxCountry: "DE" });
    expect(r.lines[0]?.rateBp).toBe(1900);
    // 2028: Vorjahr 2027 ohne Umsatz, laufendes Jahr 0 + 10.000 -> domestic.
    expect((await calculateTax(input({ shipToCountry: "DE", at: new Date("2028-03-01T10:00:00Z") }))).treatment).toBe("domestic");
    // 2025: weder Vorjahr noch laufendes Jahr betroffen.
    expect((await calculateTax(input({ shipToCountry: "DE", at: new Date("2025-06-01T10:00:00Z") }))).treatment).toBe("domestic");
    // Nur B2C-Fernverkaeufe entscheiden: Inland bleibt domestic.
    expect((await calculateTax(input({ at: new Date("2027-01-10T10:00:00Z") }))).treatment).toBe("domestic");
  });

  it("gleicht die Steuer je Satz auf die Gruppensumme ab (SdI-Pruefung 00421)", async () => {
    const r = await calculateTax(
      input({
        lines: [
          { ref: "a", vatClass: "standard", amountCents: 1_999 },
          { ref: "b", vatClass: "standard", amountCents: 1_999 },
          { ref: "c", vatClass: "standard", amountCents: 1_999 },
        ],
      }),
    );
    // Je Position 1999/1,22 = 1638,52 -> 1639 netto, 360 IVA; Summe 1080. Gruppe: 5997 brutto -> 4916 netto, 1081 IVA.
    expect(r.grossCents).toBe(5_997);
    expect(r.breakdown).toEqual([{ rateBp: 2200, netCents: 4_916, vatCents: 1_081, grossCents: 5_997 }]);
    expect(Math.abs(r.breakdown[0]!.vatCents - vatOnNet(r.breakdown[0]!.netCents, 2200))).toBeLessThanOrEqual(1);
    expect(r.lines.map((l) => [l.netCents, l.vatCents, l.grossCents])).toEqual([
      [1_638, 361, 1_999],
      [1_639, 360, 1_999],
      [1_639, 360, 1_999],
    ]);
    // Nettopreise: Nettosumme bleibt, Steuer = vatOnNet(Nettosumme).
    await updateSettings({ tax: { pricesIncludeVat: false } });
    const net = await calculateTax(
      input({
        lines: [
          { ref: "a", vatClass: "standard", amountCents: 1_025 },
          { ref: "b", vatClass: "standard", amountCents: 1_025 },
          { ref: "c", vatClass: "standard", amountCents: 1_025 },
        ],
      }),
    );
    // 1025 * 22 % = 225,5 -> 226 je Position (678); Gruppe 3075 * 22 % = 676,5 -> 677.
    expect(net.breakdown).toEqual([{ rateBp: 2200, netCents: 3_075, vatCents: 677, grossCents: 3_752 }]);
    expect(net.lines.map((l) => [l.netCents, l.vatCents, l.grossCents])).toEqual([
      [1_025, 225, 1_250],
      [1_025, 226, 1_251],
      [1_025, 226, 1_251],
    ]);
  });

  it("B2B mit gepruefter USt-IdNr. eines anderen EU-Lands: reverse_charge, netto ueber den IT-Satz", async () => {
    const r = await calculateTax(
      input({
        shipToCountry: "DE",
        customerType: "b2b",
        vatNumber: "DE 123456789",
        vatNumberValidated: true,
        lines: [
          { ref: "a", vatClass: "standard", amountCents: 12_200 },
          { ref: "b", vatClass: "reduced", amountCents: 1_100 },
        ],
      }),
    );
    expect(r).toMatchObject({ treatment: "reverse_charge", taxCountry: "DE", netCents: 11_000, vatCents: 0, grossCents: 11_000 });
    expect(r.lines).toEqual([
      { ref: "a", rateBp: 0, netCents: 10_000, vatCents: 0, grossCents: 10_000 },
      { ref: "b", rateBp: 0, netCents: 1_000, vatCents: 0, grossCents: 1_000 },
    ]);
    expect(r.breakdown).toEqual([{ rateBp: 0, netCents: 11_000, vatCents: 0, grossCents: 11_000 }]);
  });

  it("B2B ohne gueltige Nummer, mit IT-Nummer oder Lieferung nach IT: kein reverse_charge", async () => {
    const b2b = { shipToCountry: "DE", customerType: "b2b" as const };
    expect((await calculateTax(input({ ...b2b, vatNumber: "DE123456789", vatNumberValidated: false }))).treatment).toBe("domestic");
    expect((await calculateTax(input({ ...b2b, vatNumber: "DE123456789" }))).treatment).toBe("domestic");
    expect((await calculateTax(input({ ...b2b, vatNumber: null, vatNumberValidated: true }))).treatment).toBe("domestic");
    expect((await calculateTax(input({ ...b2b, vatNumber: "IT12345678903", vatNumberValidated: true }))).treatment).toBe("domestic");
    expect((await calculateTax(input({ ...b2b, vatNumber: "XX123", vatNumberValidated: true }))).treatment).toBe("domestic");
    expect(
      (await calculateTax(input({ shipToCountry: "IT", customerType: "b2b", vatNumber: "DE123456789", vatNumberValidated: true }))).treatment,
    ).toBe("domestic");
    // B2C mit (zufaellig) gepruefter Nummer bleibt B2C.
    expect((await calculateTax(input({ shipToCountry: "DE", vatNumber: "DE123456789", vatNumberValidated: true }))).treatment).toBe("domestic");
    // Mit OSS wird der Unternehmer ohne gueltige Nummer wie ein Verbraucher besteuert.
    await updateSettings({ tax: { ossRegistered: true } });
    expect((await calculateTax(input({ ...b2b, vatNumber: "DE123456789", vatNumberValidated: false }))).treatment).toBe("oss");
  });

  it("griechische Nummer mit Praefix EL gilt als andere EU-Nummer", async () => {
    const r = await calculateTax(input({ shipToCountry: "GR", customerType: "b2b", vatNumber: "EL123456789", vatNumberValidated: true }));
    expect(r).toMatchObject({ treatment: "reverse_charge", taxCountry: "GR" });
  });

  it("Nettopreise: Steuer wird aufgeschlagen", async () => {
    await updateSettings({ tax: { pricesIncludeVat: false, ossRegistered: true } });
    const it = await calculateTax(input({ lines: [{ ref: "a", vatClass: "standard", amountCents: 10_000 }] }));
    expect(it.lines[0]).toEqual({ ref: "a", rateBp: 2200, netCents: 10_000, vatCents: 2_200, grossCents: 12_200 });
    const hu = await calculateTax(input({ shipToCountry: "HU", lines: [{ ref: "a", vatClass: "standard", amountCents: 10_000 }] }));
    expect(hu.lines[0]).toEqual({ ref: "a", rateBp: 2700, netCents: 10_000, vatCents: 2_700, grossCents: 12_700 });
    const rc = await calculateTax(
      input({
        shipToCountry: "HU",
        customerType: "b2b",
        vatNumber: "HU12345678",
        vatNumberValidated: true,
        lines: [{ ref: "a", vatClass: "standard", amountCents: 10_000 }],
      }),
    );
    expect(rc.lines[0]).toEqual({ ref: "a", rateBp: 0, netCents: 10_000, vatCents: 0, grossCents: 10_000 });
  });

  it("rundet je Position; Aufschluesselung und Summen stimmen centgenau ueberein", async () => {
    const r = await calculateTax(
      input({
        lines: [
          { ref: "a", vatClass: "standard", amountCents: 999 },
          { ref: "b", vatClass: "standard", amountCents: 999 },
          { ref: "c", vatClass: "standard", amountCents: 999 },
          { ref: "d", vatClass: "reduced", amountCents: 333 },
          { ref: "e", vatClass: "super_reduced", amountCents: 105 },
          { ref: "f", vatClass: "zero", amountCents: 250 },
          { ref: "discount", vatClass: "standard", amountCents: -101 },
          { ref: "shipping", vatClass: "standard", amountCents: 490 },
        ],
      }),
    );
    // 999/1,22 = 818,85 -> 819 je Position; die Gruppe 22 % (3386 brutto -> 2775 netto, 611 IVA) liegt einen Cent
    // ueber der Positionssumme (610); der Cent wird der groessten Position zugeschlagen.
    expect(r.lines.slice(0, 3).map((l) => l.netCents)).toEqual([818, 819, 819]);
    expect(r.lines.slice(0, 3).map((l) => l.vatCents)).toEqual([181, 180, 180]);
    expect(r.lines.find((l) => l.ref === "discount")).toEqual({ ref: "discount", rateBp: 2200, netCents: -83, vatCents: -18, grossCents: -101 });
    expect(r.lines.find((l) => l.ref === "f")).toEqual({ ref: "f", rateBp: 0, netCents: 250, vatCents: 0, grossCents: 250 });
    expect(r.breakdown.map((b) => b.rateBp)).toEqual([2200, 1000, 400, 0]);
    for (const line of r.lines) expect(line.netCents + line.vatCents).toBe(line.grossCents);
    for (const group of r.breakdown) {
      const members = r.lines.filter((l) => l.rateBp === group.rateBp);
      expect(group.netCents).toBe(members.reduce((s, l) => s + l.netCents, 0));
      expect(group.vatCents).toBe(members.reduce((s, l) => s + l.vatCents, 0));
      expect(group.grossCents).toBe(group.netCents + group.vatCents);
      expect(Math.abs(group.vatCents - vatOnNet(group.netCents, group.rateBp))).toBeLessThanOrEqual(1);
    }
    expect(r.netCents).toBe(r.breakdown.reduce((s, b) => s + b.netCents, 0));
    expect(r.vatCents).toBe(r.breakdown.reduce((s, b) => s + b.vatCents, 0));
    expect(r.grossCents).toBe(999 * 3 + 333 + 105 + 250 - 101 + 490);
    expect(r.grossCents).toBe(r.netCents + r.vatCents);
  });

  it("verwendet den Satz zum Stichtag", async () => {
    await updateSettings({ tax: { ossRegistered: true } });
    const before = await calculateTax(input({ shipToCountry: "EE", at: new Date("2025-06-01T10:00:00Z") }));
    const after = await calculateTax(input({ shipToCountry: "EE", at: new Date("2025-08-01T10:00:00Z") }));
    expect(before.lines[0]?.rateBp).toBe(2200);
    expect(after.lines[0]?.rateBp).toBe(2400);
  });

  it("lehnt nicht belieferte und Nicht-EU-Laender ab", async () => {
    await expectDomainError(calculateTax(input({ shipToCountry: "CH" })), "country_not_supported");
    await expectDomainError(calculateTax(input({ shipToCountry: "US" })), "country_not_supported");
    await updateSettings({ shop: { shipToCountries: ["IT", "DE", "CH"] } });
    await expectDomainError(calculateTax(input({ shipToCountry: "FR" })), "country_not_supported");
    await expectDomainError(calculateTax(input({ shipToCountry: "CH" })), "country_not_supported");
    expect((await calculateTax(input({ shipToCountry: "de" }))).treatment).toBe("domestic");
  });

  it("lehnt ungueltige Eingaben ab", async () => {
    await expectDomainError(calculateTax(input({ lines: [{ ref: "a", vatClass: "standard", amountCents: 10.5 }] })), "invalid_input");
    await expectDomainError(calculateTax(input({ shipToCountry: "ITA" })), "invalid_input");
  });

  it("leere Positionsliste ergibt Nullsummen", async () => {
    const r = await calculateTax(input({ lines: [] }));
    expect(r).toMatchObject({ lines: [], breakdown: [], netCents: 0, vatCents: 0, grossCents: 0 });
  });

  it("wirft vat_rate_missing, wenn fuer das Steuerland kein Satz gepflegt ist", async () => {
    const db = await getDb();
    await db.delete(vatRates);
    await upsertVatRate({ country: "DE", vatClass: "standard", rateBp: 1900, validFrom: "2024-01-01" });
    await expectDomainError(calculateTax(input()), "vat_rate_missing");
  });
});

describe("calculateTax - forfettario", () => {
  beforeEach(async () => {
    await seedVatRates();
    await updateSettings({ tax: { regime: "forfettario", ossRegistered: false, pricesIncludeVat: true } });
  });

  it("Inland und EU-B2C unter der Schwelle: forfettario_no_vat, Preis ist Endbetrag", async () => {
    for (const shipToCountry of ["IT", "DE"]) {
      const r = await calculateTax(input({ shipToCountry }));
      expect(r).toMatchObject({ regime: "forfettario", treatment: "forfettario_no_vat", taxCountry: "IT", netCents: 12_200, vatCents: 0, grossCents: 12_200 });
      expect(r.lines).toEqual([{ ref: "a", rateBp: 0, netCents: 12_200, vatCents: 0, grossCents: 12_200 }]);
      expect(r.breakdown).toEqual([{ rateBp: 0, netCents: 12_200, vatCents: 0, grossCents: 12_200 }]);
    }
  });

  it("EU-B2C mit OSS-Registrierung: forfettario_oss mit Satz des Bestimmungslands", async () => {
    await updateSettings({ tax: { ossRegistered: true } });
    const r = await calculateTax(input({ shipToCountry: "FR" }));
    expect(r).toMatchObject({ treatment: "forfettario_oss", taxCountry: "FR", grossCents: 12_200 });
    // 12200 / 1,20 = 10166,67 -> 10167
    expect(r.lines[0]).toEqual({ ref: "a", rateBp: 2000, netCents: 10_167, vatCents: 2_033, grossCents: 12_200 });
    // Inland bleibt ohne IVA.
    expect((await calculateTax(input())).treatment).toBe("forfettario_no_vat");
  });

  it("EU-B2C nach Ueberschreiten der Schwelle: forfettario_oss", async () => {
    await updateSettings({ tax: { ossThresholdCents: 10_000 } });
    // Endpreise ohne IVA zaehlen voll: 0 + 5.000 <= 10.000.
    const small = { lines: [{ ref: "a", vatClass: "standard" as const, amountCents: 5_000 }] };
    expect((await calculateTax(input({ shipToCountry: "ES", ...small }))).treatment).toBe("forfettario_no_vat");
    // Diese Lieferung ueberschreitet die Schwelle selbst (12.200 > 10.000).
    expect((await calculateTax(input({ shipToCountry: "ES" }))).treatment).toBe("forfettario_oss");
    await insertOrder(); // 10.500 > 10.000
    const r = await calculateTax(input({ shipToCountry: "ES", ...small }));
    expect(r).toMatchObject({ treatment: "forfettario_oss", taxCountry: "ES" });
    expect(r.lines[0]?.rateBp).toBe(2100);
    // Vorjahr ueber der Schwelle wirkt auch im Folgejahr.
    expect((await calculateTax(input({ shipToCountry: "ES", ...small, at: new Date("2027-01-05T10:00:00Z") }))).treatment).toBe("forfettario_oss");
    expect((await calculateTax(input({ shipToCountry: "ES", ...small, at: new Date("2028-01-05T10:00:00Z") }))).treatment).toBe("forfettario_no_vat");
  });

  it("EU-B2B mit gepruefter Nummer: forfettario_no_vat, auch mit OSS", async () => {
    await updateSettings({ tax: { ossRegistered: true } });
    const r = await calculateTax(input({ shipToCountry: "DE", customerType: "b2b", vatNumber: "DE123456789", vatNumberValidated: true }));
    expect(r).toMatchObject({ treatment: "forfettario_no_vat", taxCountry: "IT", netCents: 12_200, vatCents: 0, grossCents: 12_200 });
  });

  it("Nettopreise: forfettario_no_vat ohne Aufschlag, forfettario_oss mit Aufschlag", async () => {
    await updateSettings({ tax: { pricesIncludeVat: false } });
    const noVat = await calculateTax(input({ shipToCountry: "DE", lines: [{ ref: "a", vatClass: "standard", amountCents: 10_000 }] }));
    expect(noVat.lines[0]).toEqual({ ref: "a", rateBp: 0, netCents: 10_000, vatCents: 0, grossCents: 10_000 });
    await updateSettings({ tax: { ossRegistered: true } });
    const oss = await calculateTax(input({ shipToCountry: "DE", lines: [{ ref: "a", vatClass: "reduced", amountCents: 10_000 }] }));
    expect(oss.lines[0]).toEqual({ ref: "a", rateBp: 700, netCents: 10_000, vatCents: 700, grossCents: 10_700 });
  });
});
