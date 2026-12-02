/**
 * Bewertung der Ersteinrichtung (Installation Center) als reine Funktion: aus gesammelten Fakten wird je
 * Schritt "erledigt / offen / nicht verbunden" plus Liste der fehlenden Voraussetzungen.
 * Texte stehen NICHT hier, sondern in messages/admin/<de|it>/setup.json (Schluessel steps.<key>.*).
 */

export const SETUP_GROUPS = ["company", "connections", "commerce", "automation", "security"] as const;
export type SetupGroup = (typeof SETUP_GROUPS)[number];

export const SETUP_STEP_KEYS = [
  "company",
  "support_email",
  "domain",
  "bank",
  "stripe",
  "stripe_webhook",
  "email",
  "suppliers",
  "tax",
  "shipping",
  "vat_rates",
  "products",
  "profit",
  "automation",
  "limits",
  "notifications",
  "app_secret",
  "cron",
  "admin_account",
  "admin_mfa",
] as const;
export type SetupStepKey = (typeof SETUP_STEP_KEYS)[number];

/** Fehlende Pflichtangaben des Unternehmens (Schluessel fuer die Uebersetzung unter fields.*). */
export const COMPANY_FIELD_KEYS = ["legalName", "vatNumber", "codiceFiscale", "line1", "postalCode", "city", "province", "country", "email"] as const;
export type CompanyFieldKey = (typeof COMPANY_FIELD_KEYS)[number];

export type SetupFacts = {
  production: boolean;
  appUrl: string;
  company: {
    legalName: string;
    vatNumberValid: boolean;
    codiceFiscale: string;
    codiceFiscaleValid: boolean;
    line1: string;
    postalCode: string;
    city: string;
    province: string;
    country: string;
    email: string;
    iban: string;
  };
  supportEmail: string;
  appSecretLength: number;
  cronSecretSet: boolean;
  stripeMode: "test" | "live" | "not_connected";
  stripeLiveKeyBlocked: boolean;
  stripeWebhookSet: boolean;
  smtpHostSet: boolean;
  senderSet: boolean;
  activeSuppliers: number;
  taxReviewed: boolean;
  taxRegime: "forfettario" | "ordinario";
  shipToCountries: number;
  activeShippingRates: number;
  vatRateRows: number;
  sellableProducts: number;
  pricing: { defaultMinProfitCents: number | null; defaultMinMarginBp: number | null };
  controlMode: "manual" | "semi" | "autopilot";
  controlReviewed: boolean;
  limits: { dailySpendCents: number; monthlySpendCents: number; maxPurchaseOrderCents: number };
  notifications: { emailAdmin: string; telegramConnected: boolean };
  adminCount: number;
  adminWithMfaCount: number;
};

export type SetupStepState = "done" | "open" | "not_connected";

export type SetupStepResult = {
  key: SetupStepKey;
  group: SetupGroup;
  state: SetupStepState;
  /** Pflicht fuer den Verkauf (true) oder Empfehlung (false). */
  required: boolean;
  /** Platzhalter fuer die uebersetzten Hinweise (z. B. Anzahl, fehlende Felder). */
  detail: Record<string, string | number>;
  /** Untervariante des Hinweistextes (z. B. "live", "test", "manual"). */
  variant: string | null;
  /** Verwaltungsseite, auf der der Schritt erledigt wird; null = Umgebungsvariable/Kommandozeile. */
  href: string | null;
};

export type SetupEvaluation = {
  steps: SetupStepResult[];
  done: number;
  total: number;
  /** 0..100, ganzzahlig. */
  percent: number;
  /** Offene Pflichtschritte = fehlende Voraussetzungen fuer den Verkauf. */
  missingRequired: SetupStepKey[];
  missingCompanyFields: CompanyFieldKey[];
  ready: boolean;
};

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** IBAN-Pruefung (Laenge 15-34, Pruefziffer mod 97 nach ISO 13616). */
export function isValidIban(value: string): boolean {
  const iban = value.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  if (iban.startsWith("IT") && iban.length !== 27) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const digits = /[A-Z]/.test(char) ? String(char.charCodeAt(0) - 55) : char;
    for (const d of digits) remainder = (remainder * 10 + Number(d)) % 97;
  }
  return remainder === 1;
}

/** APP_URL fuer den Betrieb: gueltige Adresse; in Produktion https und kein localhost/IP-Literal. */
export function checkAppUrl(appUrl: string, production: boolean): { ok: boolean; reason: "invalid" | "not_https" | "localhost" | null; host: string | null } {
  let url: URL;
  try {
    url = new URL(appUrl);
  } catch {
    return { ok: false, reason: "invalid", host: null };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "invalid", host: null };
  const host = url.hostname.toLowerCase();
  if (production) {
    if (url.protocol !== "https:") return { ok: false, reason: "not_https", host };
    if (host === "localhost" || host.endsWith(".localhost") || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith("[")) {
      return { ok: false, reason: "localhost", host };
    }
  }
  return { ok: true, reason: null, host };
}

export function missingCompanyFieldKeys(c: SetupFacts["company"]): CompanyFieldKey[] {
  const checks: [CompanyFieldKey, boolean][] = [
    ["legalName", c.legalName.trim() !== ""],
    ["vatNumber", c.vatNumberValid],
    ["codiceFiscale", c.codiceFiscale.trim() !== "" && c.codiceFiscaleValid],
    ["line1", c.line1.trim() !== ""],
    ["postalCode", /^\d{5}$/.test(c.postalCode.trim())],
    ["city", c.city.trim() !== ""],
    ["province", /^[A-Za-z]{2}$/.test(c.province.trim())],
    ["country", c.country.trim().toUpperCase() === "IT"],
    ["email", EMAIL_RE.test(c.email.trim())],
  ];
  return checks.filter(([, ok]) => !ok).map(([key]) => key);
}

const SETTINGS = "/admin/settings";

export function evaluateSetup(f: SetupFacts): SetupEvaluation {
  const steps: SetupStepResult[] = [];
  const add = (key: SetupStepKey, group: SetupGroup, done: boolean, required: boolean, href: string | null, extra: Partial<Pick<SetupStepResult, "detail" | "variant" | "state">> = {}) => {
    steps.push({ key, group, state: extra.state ?? (done ? "done" : "open"), required, detail: extra.detail ?? {}, variant: extra.variant ?? null, href });
  };

  const missingCompany = missingCompanyFieldKeys(f.company);
  add("company", "company", missingCompany.length === 0, true, "/admin/setup#company", { detail: { count: missingCompany.length } });
  const contact = f.supportEmail.trim() !== "" || f.company.email.trim() !== "";
  add("support_email", "company", contact, true, SETTINGS);
  const url = checkAppUrl(f.appUrl, f.production);
  add("domain", "company", url.ok, f.production, null, { detail: { url: f.appUrl }, variant: url.reason });
  const ibanSet = f.company.iban.trim() !== "";
  add("bank", "company", ibanSet && isValidIban(f.company.iban), false, "/admin/setup#bank", { variant: ibanSet && !isValidIban(f.company.iban) ? "invalid" : null });

  add("stripe", "connections", f.stripeMode !== "not_connected", true, null, {
    state: f.stripeMode === "not_connected" ? "not_connected" : "done",
    variant: f.stripeMode === "not_connected" ? (f.stripeLiveKeyBlocked ? "live_blocked" : "missing") : f.stripeMode,
  });
  add("stripe_webhook", "connections", f.stripeWebhookSet, true, null, { state: f.stripeWebhookSet ? "done" : "not_connected" });
  const emailOk = f.smtpHostSet && f.senderSet;
  add("email", "connections", emailOk, f.production, `${SETTINGS}/email`, {
    state: emailOk ? "done" : "not_connected",
    variant: !f.smtpHostSet ? "no_host" : !f.senderSet ? "no_sender" : null,
  });
  add("suppliers", "commerce", f.activeSuppliers > 0, true, "/admin/suppliers", { detail: { count: f.activeSuppliers } });
  add("tax", "commerce", f.taxReviewed, true, `${SETTINGS}/tax`, { variant: f.taxRegime });
  add("shipping", "commerce", f.shipToCountries > 0 && f.activeShippingRates > 0, true, "/admin/shipping", {
    detail: { countries: f.shipToCountries, rates: f.activeShippingRates },
  });
  add("vat_rates", "commerce", f.vatRateRows > 0, false, `${SETTINGS}/vat-rates`, { detail: { count: f.vatRateRows } });
  add("products", "commerce", f.sellableProducts > 0, true, "/admin/products", { detail: { count: f.sellableProducts } });
  add("profit", "commerce", f.pricing.defaultMinProfitCents !== null || f.pricing.defaultMinMarginBp !== null, false, `${SETTINGS}/pricing`);

  add("automation", "automation", f.controlReviewed, false, `${SETTINGS}/control`, { variant: f.controlMode });
  const limitsSet = f.limits.dailySpendCents > 0 && f.limits.monthlySpendCents > 0 && f.limits.maxPurchaseOrderCents > 0;
  // Im manuellen Modus loest der Shop keine Ausgaben selbst aus: Limits sind dann nicht noetig (0 = gesperrt).
  add("limits", "automation", f.controlMode === "manual" || limitsSet, f.controlMode !== "manual", `${SETTINGS}/control`, {
    variant: f.controlMode === "manual" && !limitsSet ? "manual" : null,
  });
  const notifyOk = f.notifications.emailAdmin.trim() !== "" || f.notifications.telegramConnected;
  add("notifications", "automation", notifyOk, false, `${SETTINGS}/notifications`, { variant: f.notifications.telegramConnected ? "telegram" : null });

  add("app_secret", "security", f.appSecretLength >= 32, f.production, null);
  add("cron", "security", f.cronSecretSet, false, "/admin/automation");
  add("admin_account", "security", f.adminCount > 0, true, "/admin/users");
  add("admin_mfa", "security", f.adminCount > 0 && f.adminWithMfaCount === f.adminCount, false, "/admin/security", {
    detail: { missing: Math.max(f.adminCount - f.adminWithMfaCount, 0), total: f.adminCount },
  });

  const done = steps.filter((s) => s.state === "done").length;
  const missingRequired = steps.filter((s) => s.required && s.state !== "done").map((s) => s.key);
  return {
    steps,
    done,
    total: steps.length,
    percent: steps.length === 0 ? 0 : Math.floor((done / steps.length) * 100),
    missingRequired,
    missingCompanyFields: missingCompany,
    ready: missingRequired.length === 0,
  };
}
