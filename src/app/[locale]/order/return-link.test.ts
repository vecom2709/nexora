import { describe, expect, it } from "vitest";
import { returnRequestHref } from "./return-link";

const paid = { id: "11111111-1111-4111-8111-111111111111", number: "NX-2026-0001", status: "delivered", paidAt: new Date("2026-11-01T10:00:00Z") };

describe("Link 'Retoure beantragen' auf der Bestellseite", () => {
  it("fuehrt Gaeste mit Bestellnummer und Token zum Retourenformular (URL-kodiert)", () => {
    expect(returnRequestHref({ ...paid, number: "NX 1/2" }, { via: "token", token: "abc+def/ghi=jklmnop" })).toBe(
      "/returns?order=NX%201%2F2&token=abc%2Bdef%2Fghi%3Djklmnop",
    );
  });

  it("fuehrt angemeldete Besitzer in das Kundenkonto", () => {
    expect(returnRequestHref(paid, { via: "owner" })).toBe(`/account/returns/new?order=${paid.id}`);
  });

  it("zeigt keinen Link fuer unbezahlte, stornierte oder voll erstattete Bestellungen", () => {
    expect(returnRequestHref({ ...paid, paidAt: null, status: "pending_payment" }, { via: "token", token: "x".repeat(20) })).toBeNull();
    expect(returnRequestHref({ ...paid, status: "cancelled" }, { via: "owner" })).toBeNull();
    expect(returnRequestHref({ ...paid, status: "refunded" }, { via: "owner" })).toBeNull();
  });

  it("zeigt Gaesten ohne gueltiges Token keinen Link", () => {
    expect(returnRequestHref(paid, { via: "token", token: null })).toBeNull();
  });

  it.each(["paid", "processing", "shipped", "delivered", "partially_refunded"])("erlaubt den Status %s", (status) => {
    expect(returnRequestHref({ ...paid, status }, { via: "owner" })).not.toBeNull();
  });
});
