import "server-only";
import type { PublisherModule } from "@/server/contracts";
import { registerRecurringTask } from "@/server/jobs";
import { approve, autoPublishEligible, reject, requestPublish } from "./service";

/**
 * Product Publisher: Veroeffentlichung nur bei bestandenen Qualitaets-, Rechts-, Sicherheits- und
 * Rentabilitaetspruefungen; Freigabemodus (settings.control.requireApproval.newProducts); Autopilot.
 * Prueft keine Berechtigung (Aufrufer: products.publish bzw. products.write).
 */
export { requestPublish, approve, reject, autoPublishEligible };
export { blockingFailures, getPublishState, listPendingApprovals, runPublishChecks, REQUIRED_PUBLISH_LOCALES } from "./service";
export { mainFeature, suggestSeoTitle, SEO_TITLE_MAX } from "./seo";

// Autopilot: einmal je Stunde (Minute 5) pruefen; ausserhalb des Modus autopilot kehrt die Funktion sofort zurueck.
registerRecurringTask("publisher.autopilot", async (now) => {
  if (now.getUTCMinutes() !== 5) return;
  await autoPublishEligible({ limit: 50 });
});

const _contract: PublisherModule = { requestPublish, approve, reject, autoPublishEligible };
void _contract;
