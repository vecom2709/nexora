import "server-only";
import { and, count, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLog, suppliers, vatRates } from "@/db/schema";
import { env } from "@/lib/env";
import { getSettings } from "@/server/settings";
import { getSetupStatus } from "@/server/settings/status";
import { isValidCodiceFiscale, isValidPartitaIva } from "@/server/tax";
import { evaluateSetup, type SetupEvaluation, type SetupFacts } from "./setup-evaluate";
import { stripeModeFromEnv, telegramState } from "./status";

/** Audit-Aktionen, die zeigen, dass der Betreiber den Bereich ausdruecklich geprueft und gespeichert hat. */
const TAX_REVIEW_ACTIONS = ["settings.tax_updated", "settings.tax_regime_changed"];
const CONTROL_REVIEW_ACTIONS = ["settings.control_updated", "control.mode_changed", "control.limits_updated"];

async function hasAudit(actions: string[]): Promise<boolean> {
  const db = await getDb();
  const [row] = await db.select({ n: count() }).from(auditLog).where(inArray(auditLog.action, actions));
  return (row?.n ?? 0) > 0;
}

/**
 * Sammelt alle Fakten fuer das Installation Center. Erweitert getSetupStatus() (Modul settings) um Domain,
 * Bankkonto, Lieferanten, Steuer-Pruefung, Gewinnvorgaben, Automatisierung, Limits und Benachrichtigungen.
 * Liest nur; prueft keine Berechtigung (Aufrufer: settings.write).
 */
export async function collectSetupFacts(): Promise<SetupFacts> {
  const [base, settings, taxReviewed, controlReviewed] = await Promise.all([
    getSetupStatus(),
    getSettings(),
    hasAudit(TAX_REVIEW_ACTIONS),
    hasAudit(CONTROL_REVIEW_ACTIONS),
  ]);
  const db = await getDb();
  const [supplierRow] = await db.select({ n: count() }).from(suppliers).where(and(eq(suppliers.active, true)));
  const [vatRow] = await db.select({ n: count() }).from(vatRates);
  const e = env();
  const c = settings.company;
  const stripeKey = e.STRIPE_SECRET_KEY.trim();
  return {
    production: e.NODE_ENV === "production",
    appUrl: e.APP_URL,
    company: {
      legalName: c.legalName,
      vatNumberValid: isValidPartitaIva(c.vatNumber),
      codiceFiscale: c.codiceFiscale,
      codiceFiscaleValid: c.codiceFiscale.trim() === "" ? false : isValidCodiceFiscale(c.codiceFiscale),
      line1: c.address.line1,
      postalCode: c.address.postalCode,
      city: c.address.city,
      province: c.address.province,
      country: c.address.country,
      email: c.email,
      iban: c.iban,
    },
    supportEmail: settings.shop.supportEmail,
    appSecretLength: e.APP_SECRET.length,
    cronSecretSet: e.CRON_SECRET.trim() !== "",
    stripeMode: stripeModeFromEnv(),
    stripeLiveKeyBlocked: (stripeKey.startsWith("sk_live_") || stripeKey.startsWith("rk_live_")) && e.STRIPE_LIVE_MODE_CONFIRMED !== "true",
    stripeWebhookSet: e.STRIPE_WEBHOOK_SECRET.trim() !== "",
    smtpHostSet: base.smtpConfigured,
    senderSet: e.SMTP_FROM.trim() !== "" || c.email.trim() !== "",
    activeSuppliers: supplierRow?.n ?? 0,
    taxReviewed,
    taxRegime: settings.tax.regime,
    shipToCountries: settings.shop.shipToCountries.length,
    activeShippingRates: base.shippingRateCount,
    vatRateRows: vatRow?.n ?? 0,
    sellableProducts: base.activeProductCount,
    pricing: { defaultMinProfitCents: settings.pricing.defaultMinProfitCents, defaultMinMarginBp: settings.pricing.defaultMinMarginBp },
    controlMode: settings.control.mode,
    controlReviewed,
    limits: {
      dailySpendCents: settings.control.limits.dailySpendCents,
      monthlySpendCents: settings.control.limits.monthlySpendCents,
      maxPurchaseOrderCents: settings.control.limits.maxPurchaseOrderCents,
    },
    notifications: {
      emailAdmin: settings.notifications.emailAdmin,
      telegramConnected: telegramState(e.TELEGRAM_BOT_TOKEN, settings.notifications.telegramEnabled, settings.notifications.telegramChatId) === "connected",
    },
    adminCount: base.adminCount,
    adminWithMfaCount: base.adminWithMfaCount,
  };
}

/** Stand der Ersteinrichtung mit Fortschritt und fehlenden Voraussetzungen. */
export async function getSetupOverview(): Promise<SetupEvaluation & { facts: SetupFacts }> {
  const facts = await collectSetupFacts();
  return { ...evaluateSetup(facts), facts };
}
