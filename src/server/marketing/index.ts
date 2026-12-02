import "server-only";
import type { MarketingModule } from "@/server/contracts";
import { enqueueJob, registerJobHandler, registerRecurringTask } from "@/server/jobs";
import { getSettings } from "@/server/settings";
import { runAbandonedCart } from "./abandoned-cart";
import { recordConsent, withdrawConsent } from "./consent";
import { listCampaigns } from "./campaigns";
import { merchantFeed } from "./feed";

/**
 * Modul marketing: Google-Merchant-Feed, Werbeeinwilligungen (Double-Opt-in, Widerruf), Warenkorb-Erinnerungen,
 * Kampagnen (Planung und Auswertung aus echten Bestellungen), Social-Media-Textvorlagen (nur manuelle
 * Veroeffentlichung). Keine Verbindung zu Werbe- oder Social-Media-Plattformen, keine Ausgaben.
 * Modulfunktionen pruefen keine Berechtigung – das tun die Server Actions (marketing.read / marketing.write).
 */

export { merchantFeed, buildMerchantFeed, FEED_TARGET_COUNTRIES, FEED_CONTENT_TYPE, isValidGtin, xmlEscape } from "./feed";
export type { FeedBuildResult, FeedProductCheck, FeedSkipReason, FeedWarning } from "./feed";
export {
  recordConsent,
  confirmConsent,
  withdrawConsent,
  findValidConsent,
  getConsentStats,
  consentLocaleForToken,
  CONFIRMATION_VALID_DAYS,
  NEWSLETTER_CONSENT_VERSION,
} from "./consent";
export type { ConsentStats, ConfirmConsentResult, RecordConsentResult, ValidConsent } from "./consent";
export { runAbandonedCart, getAbandonedCartStats, ABANDONED_CART_MAX_STAGE, STAGE_TWO_AFTER_HOURS, MAX_CART_AGE_DAYS } from "./abandoned-cart";
export {
  listCampaigns,
  getCampaign,
  createCampaign,
  updateCampaign,
  listDiscountCodeOptions,
  getCampaignPerformance,
  getMarketingPerformance,
  campaignInputSchema,
  CAMPAIGN_CHANNELS,
  CAMPAIGN_STATUSES,
} from "./campaigns";
export type { CampaignDetail, CampaignInput, CampaignPerformance, MarketingPerformance, ProductPerformance, SalesFigures } from "./campaigns";
export {
  generateContentDrafts,
  getContentDraft,
  updateContentDraft,
  approveContentDraft,
  markContentPublishedManually,
  deleteContentDraft,
  listContentDrafts,
  listProductOptions,
  renderDraft,
  CONTENT_PLATFORMS,
  CONTENT_STATUSES,
} from "./content";
export type { ContentDraftView, ContentPlatform, ContentStatus } from "./content";
export { signUnsubscribeToken, verifyUnsubscribeToken } from "./tokens";
export { feedUrl, MARKETING_PATHS } from "./urls";

/** Abstand, in dem die Warenkorb-Erinnerungen geprueft werden. */
export const ABANDONED_CART_INTERVAL_MINUTES = 15;

/** Schluessel je 15-Minuten-Fenster: hoechstens ein Lauf je Fenster, auch bei mehreren Workern. */
export function abandonedCartDedupeKey(now: Date): string {
  const slot = Math.floor(now.getUTCMinutes() / ABANDONED_CART_INTERVAL_MINUTES);
  return `marketing.abandoned_cart:${now.toISOString().slice(0, 13)}:${slot}`;
}

registerJobHandler("marketing.abandoned_cart", async () => {
  const result = await runAbandonedCart();
  console.info(JSON.stringify({ ts: new Date().toISOString(), level: "info", msg: "abandoned_cart_run", ...result }));
});

registerRecurringTask("marketing.abandoned_cart", async (now) => {
  const settings = await getSettings();
  if (!settings.marketing.abandonedCartEnabled) return;
  await enqueueJob("marketing.abandoned_cart", {}, { dedupeKey: abandonedCartDedupeKey(now) });
});

const _contract: MarketingModule = { merchantFeed, recordConsent, withdrawConsent, runAbandonedCart, listCampaigns };
void _contract;
