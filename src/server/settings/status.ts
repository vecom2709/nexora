import "server-only";
import { and, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { products, shippingRates, users, variants, vatRates } from "@/db/schema";
import { env } from "@/lib/env";
import { getSettings, type ShopSettings } from "./index";

export type SetupStepKey =
  | "company"
  | "support_email"
  | "app_secret"
  | "stripe"
  | "stripe_webhook"
  | "smtp"
  | "shipping_rates"
  | "vat_rates"
  | "products"
  | "admin_account"
  | "admin_mfa"
  | "cron_secret";

export type SetupStep = {
  key: SetupStepKey;
  /** Kurzbezeichnung (deutsch, fuer die Verwaltung). */
  label: string;
  done: boolean;
  /** true = ohne diesen Schritt kann der Shop nicht verkaufen; false = empfohlen. */
  required: boolean;
  /** Was fehlt bzw. der aktuelle Stand. */
  hint: string | null;
  /** Verwaltungsseite, auf der der Schritt erledigt wird (null: Umgebungsvariable/Kommandozeile). */
  href: string | null;
};

export type SetupStatus = {
  /** true, wenn alle Pflichtschritte erledigt sind. */
  ready: boolean;
  items: SetupStep[];
  stripeMode: "test" | "live" | "unconfigured";
  company: { complete: boolean; missing: string[] };
  smtpConfigured: boolean;
  shippingRateCount: number;
  activeProductCount: number;
  adminCount: number;
  adminWithMfaCount: number;
};

/** Pflichtangaben des Unternehmens (Impressum, Belege, FatturaPA). Liefert die Namen der fehlenden Felder. */
export function missingCompanyFields(settings: ShopSettings): string[] {
  const c = settings.company;
  const checks: [string, boolean][] = [
    ["Firmenname", c.legalName.trim() !== ""],
    ["Partita IVA", /^\d{11}$/.test(c.vatNumber.trim().replace(/^IT/i, ""))],
    ["Codice fiscale", c.codiceFiscale.trim() !== ""],
    ["Strasse", c.address.line1.trim() !== ""],
    ["CAP", /^\d{5}$/.test(c.address.postalCode.trim())],
    ["Ort", c.address.city.trim() !== ""],
    ["Provinz", /^[A-Za-z]{2}$/.test(c.address.province.trim())],
    ["E-Mail-Adresse", /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email.trim())],
  ];
  return checks.filter(([, ok]) => !ok).map(([name]) => name);
}

function stripeModeFromEnv(): "test" | "live" | "unconfigured" {
  // Gleiche Regel wie payments.stripeMode(); hier ohne das Zahlungsmodul zu laden (keine Modulzyklen).
  const e = env();
  const key = e.STRIPE_SECRET_KEY.trim();
  if (key.startsWith("sk_test_") || key.startsWith("rk_test_")) return "test";
  if ((key.startsWith("sk_live_") || key.startsWith("rk_live_")) && e.STRIPE_LIVE_MODE_CONFIRMED === "true") return "live";
  return "unconfigured";
}

/**
 * Stand der Ersteinrichtung fuer das Dashboard der Verwaltung und scripts/setup.ts.
 * Liest nur; prueft keine Berechtigung (Aufrufer: requireStaff).
 */
export async function getSetupStatus(): Promise<SetupStatus> {
  const settings = await getSettings();
  const db = await getDb();
  const e = env();

  const [rates] = await db.select({ n: count() }).from(shippingRates).where(eq(shippingRates.active, true));
  const [vat] = await db.select({ n: count() }).from(vatRates);
  const [sellable] = await db
    .select({ n: sql<number>`count(distinct ${products.id})::int` })
    .from(products)
    .innerJoin(variants, eq(variants.productId, products.id))
    .where(and(eq(products.status, "active"), eq(variants.active, true)));
  const activeAdmin = and(inArray(users.role, ["owner", "admin"]), isNull(users.deletedAt), isNotNull(users.passwordHash));
  const [admins] = await db.select({ n: count() }).from(users).where(activeAdmin);
  const [adminsMfa] = await db
    .select({ n: count() })
    .from(users)
    .where(and(activeAdmin, isNotNull(users.totpEnabledAt)));

  const missing = missingCompanyFields(settings);
  const stripeMode = stripeModeFromEnv();
  const stripeKey = e.STRIPE_SECRET_KEY.trim();
  const liveKeyBlocked = (stripeKey.startsWith("sk_live_") || stripeKey.startsWith("rk_live_")) && e.STRIPE_LIVE_MODE_CONFIRMED !== "true";
  const smtpConfigured = e.SMTP_HOST.trim() !== "";
  const senderSet = e.SMTP_FROM.trim() !== "" || settings.company.email.trim() !== "";
  const shippingRateCount = rates?.n ?? 0;
  const activeProductCount = sellable?.n ?? 0;
  const adminCount = admins?.n ?? 0;
  const adminWithMfaCount = adminsMfa?.n ?? 0;
  const production = e.NODE_ENV === "production";

  const items: SetupStep[] = [
    {
      key: "company",
      label: "Firmendaten",
      done: missing.length === 0,
      required: true,
      hint: missing.length === 0 ? null : `Es fehlt: ${missing.join(", ")}`,
      href: "/admin/settings",
    },
    {
      key: "support_email",
      label: "Kontaktadresse fuer Kunden und Systemmeldungen",
      done: settings.shop.supportEmail.trim() !== "" || settings.company.email.trim() !== "",
      required: true,
      hint:
        settings.shop.supportEmail.trim() !== "" || settings.company.email.trim() !== ""
          ? null
          : "Ohne Support- oder Firmen-E-Mail-Adresse koennen Systemmeldungen (Zahlungsabweichung, fehlgeschlagene Jobs) nicht zugestellt werden.",
      href: "/admin/settings",
    },
    {
      key: "app_secret",
      label: "APP_SECRET",
      done: e.APP_SECRET.length >= 32,
      required: production,
      hint: e.APP_SECRET.length >= 32 ? null : "Umgebungsvariable APP_SECRET mit mindestens 32 zufaelligen Zeichen setzen (siehe .env.example).",
      href: null,
    },
    {
      key: "stripe",
      label: "Stripe-Zahlung",
      done: stripeMode !== "unconfigured",
      required: true,
      hint:
        stripeMode === "live"
          ? "Live-Modus aktiv."
          : stripeMode === "test"
            ? "Testmodus: Es werden keine echten Zahlungen angenommen."
            : liveKeyBlocked
              ? "Live-Schluessel hinterlegt, aber STRIPE_LIVE_MODE_CONFIRMED ist nicht \"true\"."
              : "STRIPE_SECRET_KEY fehlt oder hat kein gueltiges Format.",
      href: null,
    },
    {
      key: "stripe_webhook",
      label: "Stripe-Webhook",
      done: e.STRIPE_WEBHOOK_SECRET.trim() !== "",
      required: true,
      hint: e.STRIPE_WEBHOOK_SECRET.trim() !== "" ? null : "STRIPE_WEBHOOK_SECRET fehlt: Zahlungen werden ohne Webhook (/api/stripe/webhook) nicht verbucht.",
      href: null,
    },
    {
      key: "smtp",
      label: "E-Mail-Versand (SMTP)",
      done: smtpConfigured && senderSet,
      required: production,
      hint: !smtpConfigured
        ? "SMTP_HOST fehlt: E-Mails werden nur protokolliert, nicht versendet."
        : senderSet
          ? null
          : "Absender fehlt: SMTP_FROM oder die Firmen-E-Mail-Adresse setzen.",
      href: null,
    },
    {
      key: "shipping_rates",
      label: "Versandtarife",
      done: shippingRateCount > 0,
      required: true,
      hint: shippingRateCount > 0 ? `${shippingRateCount} aktive(r) Tarif(e)` : "Ohne aktiven Versandtarif kann keine Bestellung abgeschlossen werden.",
      href: "/admin/shipping",
    },
    {
      key: "vat_rates",
      label: "Umsatzsteuersaetze",
      done: (vat?.n ?? 0) > 0,
      required: false,
      hint: (vat?.n ?? 0) > 0 ? null : "Tabelle vat_rates ist leer; es gilt die eingebaute Satztabelle. \"npm run setup\" traegt die Saetze ein.",
      href: null,
    },
    {
      key: "products",
      label: "Aktive Produkte",
      done: activeProductCount > 0,
      required: true,
      hint: activeProductCount > 0 ? `${activeProductCount} verkaeufliche(s) Produkt(e)` : "Noch kein aktives Produkt mit aktiver Variante.",
      href: "/admin/products",
    },
    {
      key: "admin_account",
      label: "Administratorkonto",
      done: adminCount > 0,
      required: true,
      hint: adminCount > 0 ? null : "Mit \"npm run admin:create\" anlegen.",
      href: null,
    },
    {
      key: "admin_mfa",
      label: "Zwei-Faktor-Anmeldung der Administratoren",
      done: adminCount > 0 && adminWithMfaCount === adminCount,
      required: false,
      hint:
        adminCount === 0
          ? "Noch kein Administratorkonto."
          : adminWithMfaCount === adminCount
            ? null
            : `${adminCount - adminWithMfaCount} von ${adminCount} Administratorkonten ohne zweiten Faktor.`,
      href: "/admin/users",
    },
    {
      key: "cron_secret",
      label: "Automatisierung (Cron/Worker)",
      done: e.CRON_SECRET.trim() !== "",
      required: false,
      hint: e.CRON_SECRET.trim() !== "" ? null : "CRON_SECRET fehlt: der Endpunkt /api/cron ist deaktiviert; Jobs laufen dann nur ueber \"npm run worker\".",
      href: "/admin/automation",
    },
  ];

  return {
    ready: items.every((item) => item.done || !item.required),
    items,
    stripeMode,
    company: { complete: missing.length === 0, missing },
    smtpConfigured,
    shippingRateCount,
    activeProductCount,
    adminCount,
    adminWithMfaCount,
  };
}

export type InitialComplianceResult =
  | { mode: "none" }
  | { mode: "checked"; checked: number; ok: number; missing: number; blocked: number }
  | { mode: "queued"; pending: number; error: string };

/**
 * Erste Compliance-Pruefung nach Migration bzw. Setup: Produkte, die noch nie geprueft wurden
 * (compliance_checked_at leer, z. B. Altbestand nach Migration 0003), haben den Status "missing" und sind bei
 * compliance.blockWithoutGpsr im Shop unsichtbar. Prueft genau diese Produkte (ComplianceModule.recheckAll);
 * bereits gepruefte bleiben unberuehrt, ein zweiter Aufruf findet nichts mehr. Scheitert die Pruefung,
 * wird der Job compliance.recheck fuer dieselben Produkte eingereiht (Worker/Cron holt sie nach).
 */
export async function runInitialComplianceCheck(): Promise<InitialComplianceResult> {
  const db = await getDb();
  const rows = await db
    .select({ id: products.id })
    .from(products)
    .where(and(isNull(products.complianceCheckedAt), sql`${products.status} <> 'archived'`));
  const productIds = rows.map((row) => row.id);
  if (productIds.length === 0) return { mode: "none" };
  try {
    const { recheckAll } = await import("@/server/compliance");
    const totals = { checked: 0, ok: 0, missing: 0, blocked: 0 };
    // In Bloecken, damit die Parameterliste der Abfrage begrenzt bleibt.
    for (let offset = 0; offset < productIds.length; offset += 5_000) {
      const part = await recheckAll({ productIds: productIds.slice(offset, offset + 5_000) });
      totals.checked += part.checked;
      totals.ok += part.ok;
      totals.missing += part.missing;
      totals.blocked += part.blocked;
    }
    return { mode: "checked", ...totals };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    const { enqueueJob } = await import("@/server/jobs");
    // Mehr als 10.000 IDs nimmt der Job nicht an; dann prueft er alle nicht archivierten Produkte.
    await enqueueJob("compliance.recheck", productIds.length <= 10_000 ? { productIds } : {}, { dedupeKey: "compliance.recheck:initial" });
    return { mode: "queued", pending: productIds.length, error: error.slice(0, 500) };
  }
}
