import "server-only";
import type { PricingModule } from "@/server/contracts";
import { enqueueJob, registerJobHandler, registerRecurringTask } from "@/server/jobs";
import { applyRules, computeCost, evaluateVariant, recommendPrice, repriceAll } from "./engine";

/**
 * Profit Engine: Vollkostenrechnung je Variante, Deckungsbeitrag, Preisempfehlung, Preisregeln,
 * automatische Deaktivierung bei negativem Deckungsbeitrag. Prueft keine Berechtigung (Aufrufer).
 */
export { computeCost, recommendPrice, evaluateVariant, applyRules, repriceAll };
export { evaluateProduct, loadPricingEnv, recommendPriceForDraft } from "./engine";
export type { ApplyRulesResult, CurrencyInfo, PricingCostBreakdown, PricingEvaluation } from "./engine";
export {
  computeCostAt,
  evaluationStatus,
  recommendPriceFor,
  roundPriceDown,
  roundPriceUp,
  convertToEurCents,
  MANDATORY_COST_KEYS,
  RISK_COST_KEYS,
  type CostInputs,
  type CostResult,
  type EvaluationStatus,
  type PriceRounding,
  type RecommendationTargets,
} from "./calc";
export {
  createPricingRule,
  deletePricingRule,
  getPricingRule,
  listPricingRules,
  updatePricingRule,
  pricingRuleInputSchema,
  type PricingRule,
  type PricingRuleInput,
} from "./rules";
export {
  formatRateMicros,
  getPricingInputs,
  parseRateToMicros,
  removeExchangeRate,
  setExchangeRate,
  setExpectedDiscountBp,
  setSupplierTerms,
  PRICING_INPUTS_KEY,
  type ExchangeRate,
  type PricingInputs,
  type SupplierTerms,
} from "./inputs";

registerJobHandler("pricing.reprice", async (payload) => {
  await repriceAll({ productIds: payload.productIds });
});

// Einmal taeglich alle Preise pruefen; das Datum im dedupeKey macht das Einreihen idempotent.
registerRecurringTask("pricing.nightly", async (now) => {
  await enqueueJob("pricing.reprice", { reason: "nightly" }, { dedupeKey: `pricing.reprice:${now.toISOString().slice(0, 10)}` });
});

const _contract: PricingModule = { computeCost, recommendPrice, evaluateVariant, applyRules, repriceAll };
void _contract;
