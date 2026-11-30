import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, createTestDb } from "@/db/testing";
import { getSettings, updateSettings } from "./index";

describe("settings", () => {
  beforeAll(async () => {
    await createTestDb();
  });
  afterAll(async () => {
    await closeDb();
  });

  it("liefert Standardwerte", async () => {
    const s = await getSettings();
    expect(s.tax.regime).toBe("forfettario");
    expect(s.tax.pricesIncludeVat).toBe(true);
    expect(s.shop.shipToCountries).toContain("DE");
  });

  it("fuehrt Aenderungen tief zusammen", async () => {
    await updateSettings({ tax: { regime: "ordinario" }, company: { legalName: "Test SRL" } });
    const s = await getSettings();
    expect(s.tax.regime).toBe("ordinario");
    expect(s.tax.invoiceSeries).toBe("FT");
    expect(s.company.legalName).toBe("Test SRL");
  });
});
