import { describe, expect, it } from "vitest";
import { env } from "@/lib/env";
import { shopSettingsSchema } from "./index";

describe("Einstellungen NEXORA 1.0", () => {
  const defaults = shopSettingsSchema.parse({});

  it("Markenname und Slogan (OMLIVO)", () => {
    expect(defaults.shop.name).toBe("OMLIVO");
    expect(defaults.shop.tagline).toBe("INFINITE POSSIBILITIES");
  });

  it("Control Center startet sicher: manuell, kein Not-Aus, alle Limits gesperrt, Freigabe noetig", () => {
    expect(defaults.control).toEqual({
      mode: "manual",
      killSwitches: { purchaseOrders: false, sales: false, adSpend: false },
      limits: { dailySpendCents: 0, monthlySpendCents: 0, maxPurchaseOrderCents: 0, minLiquidityReserveCents: 0 },
      requireApproval: { newProducts: true, purchaseOrdersAboveCents: 0 },
    });
  });

  it("keine erfundenen Werte: Preis-Standardwerte und Ruecklagen sind nicht gesetzt", () => {
    expect(defaults.pricing).toEqual({ defaultMinProfitCents: null, defaultMinMarginBp: null, blockNegativeMargin: true });
    expect(defaults.reserves).toEqual({ taxReserveBp: 0, socialReserveBp: 0, refundReserveBp: 0, chargebackReserveBp: 0, fixedCostsMonthlyCents: 0 });
  });

  it("Benachrichtigungen, Marketing und Compliance", () => {
    expect(defaults.notifications).toEqual({ telegramEnabled: false, telegramChatId: "", emailAdmin: "" });
    expect(defaults.marketing.abandonedCartEnabled).toBe(false);
    expect(defaults.marketing.abandonedCartDelayMinutes).toBeGreaterThanOrEqual(30);
    expect(defaults.compliance.blockWithoutGpsr).toBe(true);
    // Der Bot-Token gehoert nicht in die Einstellungen.
    expect(JSON.stringify(defaults)).not.toMatch(/token/i);
  });

  it("alte Einstellungszeilen ohne die neuen Bloecke bleiben gueltig", () => {
    const legacy = shopSettingsSchema.parse({ shop: { name: "Mein Laden" }, tax: { regime: "ordinario" } });
    expect(legacy.shop.name).toBe("Mein Laden");
    expect(legacy.control.mode).toBe("manual");
    expect(shopSettingsSchema.safeParse({ control: { mode: "vollgas" } }).success).toBe(false);
    expect(shopSettingsSchema.safeParse({ control: { limits: { dailySpendCents: -1 } } }).success).toBe(false);
  });

  it("TELEGRAM_BOT_TOKEN ist optional", () => {
    expect(typeof env().TELEGRAM_BOT_TOKEN).toBe("string");
  });
});
