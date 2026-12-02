import "server-only";
import Stripe from "stripe";
import { env } from "@/lib/env";
import { DomainError } from "@/server/contracts";

export type StripeKeyKind = "none" | "test" | "live" | "invalid";

const LIVE_PREFIXES = ["sk_live_", "rk_live_"];
const TEST_PREFIXES = ["sk_test_", "rk_test_"];

/** Art des hinterlegten Schluessels, unabhaengig von der Live-Freigabe. */
export function stripeKeyKind(): StripeKeyKind {
  const key = env().STRIPE_SECRET_KEY.trim();
  if (key === "") return "none";
  if (LIVE_PREFIXES.some((p) => key.startsWith(p))) return "live";
  if (TEST_PREFIXES.some((p) => key.startsWith(p))) return "test";
  return "invalid";
}

export function isLiveModeConfirmed(): boolean {
  return env().STRIPE_LIVE_MODE_CONFIRMED === "true";
}

/** "live" nur mit ausdruecklicher Freigabe; ein nicht freigegebener Live-Schluessel gilt als nicht konfiguriert. */
export function stripeMode(): "test" | "live" | "unconfigured" {
  const kind = stripeKeyKind();
  if (kind === "test") return "test";
  if (kind === "live" && isLiveModeConfirmed()) return "live";
  return "unconfigured";
}

export function isStripeConfigured(): boolean {
  return stripeMode() !== "unconfigured";
}

type Holder = { client?: Stripe; key?: string; override?: Stripe };
const holder: Holder = {};

/**
 * Liefert den Stripe-Client (lazy, je Schluessel einmal aufgebaut).
 * Der Live-Riegel wird bei JEDEM Aufruf geprueft - auch bei injiziertem Test-Client.
 */
export function getStripe(): Stripe {
  const kind = stripeKeyKind();
  if (kind === "none") throw new DomainError("stripe_not_configured", "STRIPE_SECRET_KEY fehlt.");
  if (kind === "invalid") {
    throw new DomainError("stripe_not_configured", "STRIPE_SECRET_KEY hat kein gueltiges Format (sk_test_/rk_test_/sk_live_/rk_live_).");
  }
  if (kind === "live" && !isLiveModeConfirmed()) {
    throw new DomainError(
      "stripe_live_not_confirmed",
      "Live-Schluessel erkannt, aber STRIPE_LIVE_MODE_CONFIRMED ist nicht \"true\".",
    );
  }
  if (holder.override) return holder.override;
  const key = env().STRIPE_SECRET_KEY.trim();
  if (!holder.client || holder.key !== key) {
    holder.client = new Stripe(key, {
      maxNetworkRetries: 2,
      timeout: 20_000,
      appInfo: { name: "eu-dropship-commerce" },
    });
    holder.key = key;
  }
  return holder.client;
}

/** Nur fuer Tests: Client ersetzen (null = zuruecksetzen). */
export function setStripeClientForTesting(client: Stripe | null): void {
  holder.override = client ?? undefined;
  holder.client = undefined;
  holder.key = undefined;
}

export function webhookSecret(): string {
  const secret = env().STRIPE_WEBHOOK_SECRET.trim();
  if (secret === "") throw new DomainError("stripe_webhook_not_configured", "STRIPE_WEBHOOK_SECRET fehlt.");
  return secret;
}
