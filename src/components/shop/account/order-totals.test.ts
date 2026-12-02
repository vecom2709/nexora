import { describe, expect, it } from "vitest";
import { taxNoteKind } from "@/components/shop/checkout/totals";
import { accountTotalLabelKey, accountVatLines } from "./order-totals";

const line = (rateBp: number, netCents: number, vatCents: number) => ({ rateBp, netCents, vatCents, grossCents: netCents + vatCents });

describe("accountVatLines", () => {
  it("regime forfettario: keine MwSt.-Zeile trotz 0-%-Breakdown", () => {
    const lines = accountVatLines({ taxTreatment: "forfettario_no_vat", taxBreakdown: [line(0, 12200, 0)], taxCents: 0 });
    expect(lines).toEqual([]);
  });

  it("Reverse Charge: keine MwSt.-Zeile trotz 0-%-Breakdown", () => {
    const lines = accountVatLines({ taxTreatment: "reverse_charge", taxBreakdown: [line(0, 10000, 0)], taxCents: 0 });
    expect(lines).toEqual([]);
  });

  it("ausgewiesene Steuer: nur Saetze mit Steuer, aufsteigend", () => {
    const lines = accountVatLines({
      taxTreatment: "domestic",
      taxBreakdown: [line(2200, 10000, 2200), line(0, 500, 0), line(1000, 2000, 200)],
      taxCents: 2400,
    });
    expect(lines).toEqual([
      { rateBp: 1000, vatCents: 200 },
      { rateBp: 2200, vatCents: 2200 },
    ]);
  });

  it("ausgewiesene Steuer ohne Aufschluesselung: Gesamtsteuer ohne Satz", () => {
    expect(accountVatLines({ taxTreatment: "oss", taxBreakdown: [], taxCents: 1900 })).toEqual([{ rateBp: null, vatCents: 1900 }]);
    expect(accountVatLines({ taxTreatment: "oss", taxBreakdown: [], taxCents: 0 })).toEqual([]);
  });
});

describe("accountTotalLabelKey", () => {
  it("Reverse Charge bekommt das Netto-Label, alles andere den Gesamtbetrag", () => {
    expect(accountTotalLabelKey(taxNoteKind("reverse_charge"))).toBe("orders.totals.totalNet");
    expect(accountTotalLabelKey(taxNoteKind("forfettario_no_vat"))).toBe("orders.totals.total");
    expect(accountTotalLabelKey(taxNoteKind("domestic"))).toBe("orders.totals.total");
  });
});
