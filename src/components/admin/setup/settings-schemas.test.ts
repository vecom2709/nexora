import { describe, expect, it } from "vitest";
import { shopSettingsSchema } from "@/server/settings";
import {
  complianceSettingsSchema,
  controlSettingsSchema,
  diffSettings,
  marketingSettingsSchema,
  notificationSettingsSchema,
  pricingSettingsSchema,
  readControlForm,
  reservesSettingsSchema,
  setupBankSchema,
  setupCompanySchema,
} from "./settings-schemas";

function form(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

describe("Einstellungen: Control", () => {
  it("liest das Formular und speichert Cent", () => {
    const parsed = controlSettingsSchema.parse(
      readControlForm(
        form({
          mode: "semi",
          "limits.dailySpendCents": "50",
          "limits.monthlySpendCents": "1.000,00",
          "limits.maxPurchaseOrderCents": "200",
          "limits.minLiquidityReserveCents": "",
          "requireApproval.newProducts": "on",
          "requireApproval.purchaseOrdersAboveCents": "100",
        }),
      ),
    );
    expect(parsed).toEqual({
      mode: "semi",
      limits: { dailySpendCents: 5000, monthlySpendCents: 100000, maxPurchaseOrderCents: 20000, minLiquidityReserveCents: 0 },
      requireApproval: { newProducts: true, purchaseOrdersAboveCents: 10000 },
    });
    // Ergebnis passt in das Einstellungsschema.
    expect(shopSettingsSchema.safeParse({ control: parsed }).success).toBe(true);
  });

  it("Autopilot nur mit ausdruecklicher Bestaetigung; Tageslimit nicht ueber Monatslimit", () => {
    const base = readControlForm(form({ mode: "autopilot" }));
    const missing = controlSettingsSchema.safeParse(base);
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]).toMatchObject({ path: ["confirmAutopilot"], message: "validation.confirmAutopilot" });
    expect(controlSettingsSchema.safeParse({ ...base, confirmAutopilot: true }).success).toBe(true);
    const inverted = readControlForm(form({ mode: "manual", "limits.dailySpendCents": "100", "limits.monthlySpendCents": "50" }));
    expect(controlSettingsSchema.safeParse(inverted).error?.issues[0]?.message).toBe("validation.dailyAboveMonthly");
    expect(controlSettingsSchema.safeParse(readControlForm(form({ mode: "vollgas" }))).success).toBe(false);
  });
});

describe("Einstellungen: weitere Reiter", () => {
  it("Preise: leer = nicht gesetzt (null), nie erfunden", () => {
    expect(pricingSettingsSchema.parse({ defaultMinProfitCents: "", defaultMinMarginBp: "", blockNegativeMargin: true })).toEqual({
      defaultMinProfitCents: null,
      defaultMinMarginBp: null,
      blockNegativeMargin: true,
    });
    expect(pricingSettingsSchema.parse({ defaultMinProfitCents: "2,50", defaultMinMarginBp: "15", blockNegativeMargin: false })).toMatchObject({
      defaultMinProfitCents: 250,
      defaultMinMarginBp: 1500,
    });
  });

  it("Ruecklagen in Basispunkten", () => {
    expect(
      reservesSettingsSchema.parse({ taxReserveBp: "15", socialReserveBp: "24,48", refundReserveBp: "", chargebackReserveBp: "0,5", fixedCostsMonthlyCents: "120" }),
    ).toEqual({ taxReserveBp: 1500, socialReserveBp: 2448, refundReserveBp: 0, chargebackReserveBp: 50, fixedCostsMonthlyCents: 12000 });
  });

  it("Benachrichtigungen: Chat-ID-Format und Pflicht bei eingeschaltetem Telegram", () => {
    expect(notificationSettingsSchema.safeParse({ telegramEnabled: true, telegramChatId: "", emailAdmin: "" }).error?.issues[0]?.message).toBe(
      "validation.telegramChatRequired",
    );
    expect(notificationSettingsSchema.safeParse({ telegramEnabled: false, telegramChatId: "abc", emailAdmin: "" }).success).toBe(false);
    expect(notificationSettingsSchema.parse({ telegramEnabled: true, telegramChatId: "-100123", emailAdmin: "Ops@Nexora.example" })).toEqual({
      telegramEnabled: true,
      telegramChatId: "-100123",
      emailAdmin: "ops@nexora.example",
    });
  });

  it("Marketing-Verzoegerung in Grenzen, GPSR-Sperre nur mit Bestaetigung abschaltbar", () => {
    expect(marketingSettingsSchema.safeParse({ abandonedCartEnabled: true, abandonedCartDelayMinutes: "10" }).success).toBe(false);
    expect(marketingSettingsSchema.parse({ abandonedCartEnabled: true, abandonedCartDelayMinutes: "180" }).abandonedCartDelayMinutes).toBe(180);
    expect(complianceSettingsSchema.safeParse({ blockWithoutGpsr: false, confirmDisable: false }).success).toBe(false);
    expect(complianceSettingsSchema.safeParse({ blockWithoutGpsr: false, confirmDisable: true }).success).toBe(true);
  });
});

describe("Installation Center: Eingaben", () => {
  it("Unternehmensdaten werden normalisiert und geprueft", () => {
    const parsed = setupCompanySchema.parse({
      legalName: "NEXORA di Mario Rossi",
      vatNumber: "IT 0123456789 0",
      codiceFiscale: "rssmra80a01h501u",
      line1: "Via Roma 1",
      postalCode: "00100",
      city: "Roma",
      province: "rm",
      email: "Info@Nexora.example",
      pec: "",
      phone: "",
      reaNumber: "",
    });
    expect(parsed).toMatchObject({ vatNumber: "01234567890", codiceFiscale: "RSSMRA80A01H501U", province: "RM", email: "info@nexora.example" });
    const bad = setupCompanySchema.safeParse({ ...parsed, vatNumber: "123", postalCode: "1", email: "" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((i) => i.path[0]).sort()).toEqual(["email", "postalCode", "vatNumber"]);
  });

  it("IBAN optional, aber gueltig", () => {
    expect(setupBankSchema.parse({ iban: "it60 x054 2811 1010 0000 0123 456" }).iban).toBe("IT60X0542811101000000123456");
    expect(setupBankSchema.parse({ iban: "" }).iban).toBe("");
    expect(setupBankSchema.safeParse({ iban: "IT00X0542811101000000123456" }).success).toBe(false);
  });

  it("Audit-Diff nennt nur geaenderte Felder", () => {
    expect(diffSettings({ mode: "manual", limits: { a: 0, b: 1 } }, { mode: "semi", limits: { a: 0, b: 2 } })).toEqual({
      changed: ["mode", "limits.b"],
      before: { mode: "manual", "limits.b": 1 },
      after: { mode: "semi", "limits.b": 2 },
    });
  });
});
