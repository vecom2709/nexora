import { describe, expect, it } from "vitest";
import { computeFingerprint, describeThrown, normalizeMessage, normalizeSource, scrubContext, scrubMessage, stackHead } from "./fingerprint";
import { checkAppUrl, evaluateSetup, isValidIban, missingCompanyFieldKeys, type SetupFacts } from "./setup-evaluate";

const STACK_A = [
  "Error: Bestellung 1234 nicht gefunden",
  "    at loadOrder (C:\\projekt\\src\\server\\orders\\index.ts:120:11)",
  "    at async Page (/opt/shop/.next/server/app/admin/page.js?v=abc123:44:7)",
  "    at async render (/opt/shop/node_modules/next/dist/server/render.js:10:3)",
  "    at async other (/opt/shop/node_modules/x.js:1:1)",
].join("\n");

const STACK_A_MOVED = STACK_A.replace(":120:11", ":135:2").replace("?v=abc123", "?v=zzz").replace("C:\\projekt", "D:\\anderer\\ordner");

describe("Fingerprint", () => {
  it("normalisiert Zahlen, IDs und Hexwerte", () => {
    expect(normalizeMessage("Bestellung 1234 nicht gefunden")).toBe(normalizeMessage("Bestellung 98765 nicht gefunden"));
    expect(normalizeMessage("Produkt 3f1c2a1e-0000-4000-8000-000000000001 fehlt")).toBe("Produkt <id> fehlt");
    expect(normalizeMessage("hash deadbeefdeadbeef1234")).toBe("hash <hex>");
  });

  it("Stack-Kopf ohne Zeilennummern, Abfrageteile und Projektpfad", () => {
    const head = stackHead(STACK_A);
    expect(head.split("\n")).toHaveLength(3);
    expect(head).not.toMatch(/:\d+/);
    expect(head).not.toContain("?v=");
    expect(head).toContain("src/server/orders/index.ts");
    expect(stackHead(STACK_A_MOVED)).toBe(head);
    expect(stackHead(null)).toBe("");
  });

  it("gleicher Fehler -> gleicher Fingerprint, andere Quelle oder Stelle -> anderer", () => {
    const a = computeFingerprint("server", "Bestellung 1 nicht gefunden", STACK_A);
    expect(computeFingerprint("server", "Bestellung 2 nicht gefunden", STACK_A_MOVED)).toBe(a);
    expect(computeFingerprint("worker", "Bestellung 1 nicht gefunden", STACK_A)).not.toBe(a);
    expect(computeFingerprint("server", "Bestellung 1 nicht gefunden", STACK_A.replace("loadOrder", "saveOrder"))).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("Quelle wird vereinheitlicht", () => {
    expect(normalizeSource(" Job:Backup.Run ")).toBe("job:backup.run");
    expect(normalizeSource("")).toBe("unknown");
    expect(normalizeSource("a b/c")).toBe("a_b_c");
  });

  it("entfernt Geheimnisse und personenbezogene Daten aus dem Kontext", () => {
    const ctx = scrubContext({
      password: "geheim",
      nested: { apiToken: "abc", note: "Kontakt: max.mustermann@example.com" },
      url: "https://shop.example/reset?token=abcdef",
      list: ["sk_live_1234567890abcdef"],
    });
    expect(ctx).not.toBeNull();
    const text = JSON.stringify(ctx);
    expect(text).not.toContain("geheim");
    expect(text).not.toContain("max.mustermann");
    expect(text).not.toContain("token=abcdef");
    expect(text).not.toContain("sk_live_1234567890abcdef");
    expect(scrubContext(null)).toBeNull();
    expect(scrubContext({})).toBeNull();
  });

  it("Nachricht ohne Abfrageparameter, gekuerzt, nie leer", () => {
    expect(scrubMessage("Failed query: select 1\nparams: max@example.com,geheim")).not.toContain("geheim");
    expect(scrubMessage("   ")).toBe("(ohne Meldung)");
    expect(scrubMessage("Fehler ".repeat(1000)).length).toBe(2000);
  });

  it("beschreibt beliebige geworfene Werte", () => {
    expect(describeThrown(new TypeError("kaputt")).name).toBe("TypeError");
    expect(describeThrown("text").message).toBe("text");
    expect(describeThrown({ a: 1 }).message).toBe('{"a":1}');
    const withCause = new Error("aussen", { cause: new Error("innen") });
    expect(describeThrown(withCause).message).toContain("cause: innen");
  });
});

function facts(overrides: Partial<SetupFacts> = {}): SetupFacts {
  return {
    production: false,
    appUrl: "http://localhost:3000",
    company: {
      legalName: "",
      vatNumberValid: false,
      codiceFiscale: "",
      codiceFiscaleValid: false,
      line1: "",
      postalCode: "",
      city: "",
      province: "",
      country: "IT",
      email: "",
      iban: "",
    },
    supportEmail: "",
    appSecretLength: 0,
    cronSecretSet: false,
    stripeMode: "not_connected",
    stripeLiveKeyBlocked: false,
    stripeWebhookSet: false,
    smtpHostSet: false,
    senderSet: false,
    activeSuppliers: 0,
    taxReviewed: false,
    taxRegime: "forfettario",
    shipToCountries: 27,
    activeShippingRates: 0,
    vatRateRows: 0,
    sellableProducts: 0,
    pricing: { defaultMinProfitCents: null, defaultMinMarginBp: null },
    controlMode: "manual",
    controlReviewed: false,
    limits: { dailySpendCents: 0, monthlySpendCents: 0, maxPurchaseOrderCents: 0 },
    notifications: { emailAdmin: "", telegramConnected: false },
    adminCount: 0,
    adminWithMfaCount: 0,
    ...overrides,
  };
}

describe("Installation Center (Bewertung)", () => {
  it("frische Installation: nichts erfunden, Pflichtschritte offen, Stripe nicht verbunden", () => {
    const result = evaluateSetup(facts());
    expect(result.ready).toBe(false);
    expect(result.missingRequired).toEqual(
      expect.arrayContaining(["company", "support_email", "stripe", "stripe_webhook", "suppliers", "tax", "shipping", "products", "admin_account"]),
    );
    expect(result.steps.find((s) => s.key === "stripe")?.state).toBe("not_connected");
    // Im manuellen Modus sind Limits nicht noetig (0 = gesperrt).
    expect(result.steps.find((s) => s.key === "limits")).toMatchObject({ state: "done", required: false, variant: "manual" });
    // In der Entwicklung sind Domain, SMTP und APP_SECRET keine Pflicht.
    expect(result.missingRequired).not.toContain("domain");
    expect(result.missingRequired).not.toContain("email");
    expect(result.percent).toBeGreaterThanOrEqual(0);
    expect(result.percent).toBeLessThan(100);
    expect(result.total).toBe(result.steps.length);
  });

  it("Produktion verlangt https-Domain, SMTP und APP_SECRET; Autopilot verlangt Limits", () => {
    const result = evaluateSetup(facts({ production: true, controlMode: "autopilot" }));
    expect(result.missingRequired).toEqual(expect.arrayContaining(["domain", "email", "app_secret", "limits"]));
    expect(result.steps.find((s) => s.key === "domain")?.variant).toBe("not_https");
  });

  it("vollstaendige Einrichtung ist bereit", () => {
    const result = evaluateSetup(
      facts({
        production: true,
        appUrl: "https://shop.nexora.example",
        company: {
          legalName: "NEXORA di Rossi",
          vatNumberValid: true,
          codiceFiscale: "RSSMRA80A01H501U",
          codiceFiscaleValid: true,
          line1: "Via Roma 1",
          postalCode: "00100",
          city: "Roma",
          province: "RM",
          country: "IT",
          email: "info@nexora.example",
          iban: "IT60X0542811101000000123456",
        },
        supportEmail: "info@nexora.example",
        appSecretLength: 64,
        cronSecretSet: true,
        stripeMode: "test",
        stripeWebhookSet: true,
        smtpHostSet: true,
        senderSet: true,
        activeSuppliers: 1,
        taxReviewed: true,
        activeShippingRates: 2,
        vatRateRows: 100,
        sellableProducts: 3,
        pricing: { defaultMinProfitCents: 300, defaultMinMarginBp: null },
        controlReviewed: true,
        notifications: { emailAdmin: "info@nexora.example", telegramConnected: false },
        adminCount: 1,
        adminWithMfaCount: 1,
      }),
    );
    expect(result.missingRequired).toEqual([]);
    expect(result.ready).toBe(true);
    expect(result.percent).toBe(100);
  });

  it("fehlende Firmenangaben werden einzeln benannt", () => {
    const missing = missingCompanyFieldKeys({ ...facts().company, legalName: "X", postalCode: "123", country: "DE" });
    expect(missing).toContain("postalCode");
    expect(missing).toContain("country");
    expect(missing).not.toContain("legalName");
  });

  it("IBAN-Pruefziffer", () => {
    expect(isValidIban("IT60 X054 2811 1010 0000 0123 456")).toBe(true);
    expect(isValidIban("IT60X0542811101000000123457")).toBe(false);
    expect(isValidIban("DE89370400440532013000")).toBe(true);
    expect(isValidIban("IT60X05428111010000001234")).toBe(false);
    expect(isValidIban("")).toBe(false);
  });

  it("APP_URL-Pruefung", () => {
    expect(checkAppUrl("http://localhost:3000", false).ok).toBe(true);
    expect(checkAppUrl("http://localhost:3000", true)).toMatchObject({ ok: false, reason: "not_https" });
    expect(checkAppUrl("https://localhost", true)).toMatchObject({ ok: false, reason: "localhost" });
    expect(checkAppUrl("https://10.0.0.1", true)).toMatchObject({ ok: false, reason: "localhost" });
    expect(checkAppUrl("kein url", true)).toMatchObject({ ok: false, reason: "invalid" });
    expect(checkAppUrl("https://shop.example.com", true)).toEqual({ ok: true, reason: null, host: "shop.example.com" });
  });
});
