import "server-only";
import { and, asc, eq, gt, inArray, isNotNull, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { productCandidates, products, variants } from "@/db/schema";
import { writeAudit } from "@/server/auth/audit";
// Control Center direkt aus events.ts/gate.ts (ohne die Job-Registrierung des Index; gate laedt pricing nur dynamisch).
import { recordEvent } from "@/server/control/events";
import { assertAllowed } from "@/server/control/gate";
import {
  DomainError,
  type ControlMode,
  type CostBreakdown,
  type PriceRecommendation,
  type TaxRegime,
  type VariantEvaluation,
  type VatClass,
} from "@/server/contracts";
import { recordPriceChange } from "@/server/catalog/price-history";
import { getSettings } from "@/server/settings";
import {
  computeCostAt,
  convertToEurCents,
  evaluationStatus,
  recommendPriceFor,
  type CostInputs,
  type CostResult,
  type EvaluationStatus,
  type PriceRounding,
  type RecommendationTargets,
} from "./calc";
import { getPricingInputs, type PricingInputs } from "./inputs";
import { loadRuleIndex, resolveRule, type PricingRule, type RuleIndex } from "./rules";

/* ------------------------------------------------------------------ */
/* Umgebung (einmal je Lauf geladen)                                   */
/* ------------------------------------------------------------------ */

export type PricingEnv = {
  regime: TaxRegime;
  pricesIncludeVat: boolean;
  country: string;
  vatRates: Map<VatClass, number | null>;
  defaults: { minProfitCents: number | null; minMarginBp: number | null };
  blockNegativeMargin: boolean;
  mode: ControlMode;
  inputs: PricingInputs;
  rules: RuleIndex;
};

const VAT_CLASSES: VatClass[] = ["standard", "reduced", "super_reduced", "zero"];

/** Laedt Einstellungen, Steuersaetze, Regeln und Eingaben. Nicht innerhalb einer Transaktion aufrufen. */
export async function loadPricingEnv(): Promise<PricingEnv> {
  const settings = await getSettings();
  const db = await getDb();
  const [inputs, rules] = await Promise.all([getPricingInputs(db), loadRuleIndex(db)]);
  const vatRates = new Map<VatClass, number | null>();
  const country = settings.company.address.country || "IT";
  if (settings.tax.regime === "ordinario") {
    const tax = await import("@/server/tax");
    for (const vatClass of VAT_CLASSES) {
      try {
        vatRates.set(vatClass, await tax.getVatRate(country, vatClass));
      } catch (error) {
        if (error instanceof DomainError && error.code === "vat_rate_missing") vatRates.set(vatClass, null);
        else throw error;
      }
    }
  }
  return {
    regime: settings.tax.regime,
    pricesIncludeVat: settings.tax.pricesIncludeVat,
    country,
    vatRates,
    defaults: { minProfitCents: settings.pricing.defaultMinProfitCents, minMarginBp: settings.pricing.defaultMinMarginBp },
    blockNegativeMargin: settings.pricing.blockNegativeMargin,
    mode: settings.control.mode,
    inputs,
    rules,
  };
}

/* ------------------------------------------------------------------ */
/* Kontext je Variante                                                 */
/* ------------------------------------------------------------------ */

export type VariantPricingRow = {
  id: string;
  productId: string;
  priceCents: number;
  compareAtCents: number | null;
  costCents: number;
  active: boolean;
};

export type ProductPricingRow = { id: string; status: string; categoryId: string | null; supplierId: string | null; vatClass: VatClass };

export type CurrencyInfo = { code: string; rateMicros: number | null; rateUpdatedAt: string | null; rateNote: string | null };

/** CostBreakdown laut Vertrag plus Zusatzangaben fuer die Verwaltung. */
export type PricingCostBreakdown = CostBreakdown & {
  grossCents: number | null;
  supplierFeeCents: number | null;
  discountCents: number | null;
  /** Gesamtkosten sind eine Untergrenze, weil Risikoanteile nicht gepflegt sind. */
  partial: boolean;
  currency: CurrencyInfo;
};

type VariantContext = {
  base: Omit<CostInputs, "priceCents">;
  targets: RecommendationTargets;
  rule: PricingRule | null;
  currency: CurrencyInfo;
  extraUnknown: string[];
};

function contextFor(env: PricingEnv, variant: VariantPricingRow, product: ProductPricingRow, candidateShippingCents: number | null): VariantContext {
  const terms = product.supplierId ? env.inputs.supplierTerms[product.supplierId] : undefined;
  const code = terms?.currency ?? "EUR";
  const rate = code === "EUR" ? null : (env.inputs.exchangeRates[code] ?? null);
  const extraUnknown: string[] = [];
  const toEur = (amount: number | null): number | null => {
    if (amount === null) return null;
    if (code === "EUR") return amount;
    return rate ? convertToEurCents(amount, rate.rateMicros) : null;
  };
  if (code !== "EUR" && !rate) extraUnknown.push("exchangeRate");

  const rule = resolveRule(env.rules, product.categoryId);
  const vatRateBp = env.regime === "ordinario" ? (env.vatRates.get(product.vatClass) ?? null) : null;
  return {
    base: {
      regime: env.regime,
      pricesIncludeVat: env.pricesIncludeVat,
      vatRateBp,
      // Einkaufspreis 0 bedeutet im Katalog "nicht gepflegt".
      purchaseCents: variant.costCents > 0 ? toEur(variant.costCents) : null,
      supplierShippingCents: toEur(candidateShippingCents ?? terms?.shippingCents ?? null),
      supplierFeeCents: toEur(terms?.feeCents ?? null),
      paymentFeeBp: rule?.paymentFeeBp ?? null,
      paymentFeeFixedCents: rule?.paymentFeeFixedCents ?? null,
      returnRateBp: rule?.returnRateBp ?? null,
      adCostBp: rule?.adCostBp ?? null,
      otherCostBp: rule?.otherCostBp ?? null,
      discountBp: env.inputs.expectedDiscountBp,
    },
    targets: {
      minProfitCents: rule?.minProfitCents ?? env.defaults.minProfitCents,
      minMarginBp: rule?.minMarginBp ?? env.defaults.minMarginBp,
      targetMarginBp: rule?.targetMarginBp ?? null,
      maxPriceCents: rule?.maxPriceCents ?? null,
      rounding: (rule?.rounding ?? "none") as PriceRounding,
    },
    rule,
    currency: { code, rateMicros: rate?.rateMicros ?? null, rateUpdatedAt: rate?.updatedAt ?? null, rateNote: rate?.note ?? null },
    extraUnknown,
  };
}

function toBreakdown(variantId: string, cost: CostResult, ctx: VariantContext, rawCostCents: number): PricingCostBreakdown {
  const unknown = [...new Set([...cost.unknown, ...ctx.extraUnknown])];
  return {
    variantId,
    priceCents: cost.priceCents,
    netRevenueCents: cost.netRevenueCents,
    vatCents: cost.vatCents,
    // Vertrag: purchaseCents ist eine Zahl. Ist der Einkauf unbekannt, steht "purchaseCents" in unknown und hier der
    // ungeprueft gespeicherte Wert (0 = nicht gepflegt bzw. Betrag in Lieferantenwaehrung ohne Kurs).
    purchaseCents: cost.purchaseCents ?? rawCostCents,
    supplierShippingCents: cost.supplierShippingCents,
    paymentFeeCents: cost.paymentFeeCents,
    returnCostCents: cost.returnCostCents,
    adCostCents: cost.adCostCents,
    otherCostCents: cost.otherCostCents,
    totalCostCents: cost.totalCostCents,
    profitCents: cost.profitCents,
    marginBp: cost.marginBp,
    unknown,
    ruleId: ctx.rule?.id ?? null,
    grossCents: cost.grossCents,
    supplierFeeCents: cost.supplierFeeCents,
    discountCents: cost.discountCents,
    partial: cost.partial,
    currency: ctx.currency,
  };
}

/* ------------------------------------------------------------------ */
/* Bewertung je Variante                                               */
/* ------------------------------------------------------------------ */

export type PricingEvaluation = VariantEvaluation & {
  cost: PricingCostBreakdown;
  targets: RecommendationTargets;
  ruleName: string | null;
};

type Evaluated = { evaluation: PricingEvaluation; variant: VariantPricingRow; rule: PricingRule | null };

function evaluateWith(
  env: PricingEnv,
  variant: VariantPricingRow,
  product: ProductPricingRow,
  candidateShippingCents: number | null,
  automatic: boolean,
  priceOverride?: number,
): Evaluated {
  const ctx = contextFor(env, variant, product, candidateShippingCents);
  const priceCents = priceOverride ?? variant.priceCents;
  const costAt = (price: number) => computeCostAt({ ...ctx.base, priceCents: price });
  const cost = costAt(priceCents);
  const breakdown = toBreakdown(variant.id, cost, ctx, variant.costCents);
  const rec = recommendPriceFor(costAt, ctx.targets);
  const recommendation: PriceRecommendation = {
    variantId: variant.id,
    currentPriceCents: priceCents,
    recommendedPriceCents: rec.recommendedPriceCents,
    minPriceCents: rec.minPriceCents,
    maxPriceCents: rec.maxPriceCents,
    reasons: rec.reasons,
    ruleId: ctx.rule?.id ?? null,
    unknown: [...new Set([...rec.unknown, ...ctx.extraUnknown])],
  };
  const status: EvaluationStatus = evaluationStatus(cost, ctx.targets);
  const action = decideAction(env, status, recommendation, ctx.rule, variant, automatic);
  return {
    evaluation: { variantId: variant.id, status, cost: breakdown, recommendation, action, targets: ctx.targets, ruleName: ctx.rule?.name ?? null },
    variant,
    rule: ctx.rule,
  };
}

const BELOW_TARGET: readonly EvaluationStatus[] = ["negative_margin", "below_min_profit", "below_min_margin", "above_max_price"];

/**
 * Was applyRules tut:
 * - adjust_price: Regel mit autoAdjust und abweichender Empfehlung. Automatisch (Job) nur im Modus autopilot;
 *   eine Person darf die Regeln in jedem Modus anwenden.
 * - deactivate: negativer Deckungsbeitrag bei settings.pricing.blockNegativeMargin (Standard) oder Regel mit
 *   autoDeactivate bei verfehlten Mindestwerten. Schutzmassnahme - in jedem Modus erlaubt.
 */
function decideAction(
  env: PricingEnv,
  status: EvaluationStatus,
  rec: PriceRecommendation,
  rule: PricingRule | null,
  variant: VariantPricingRow,
  automatic: boolean,
): VariantEvaluation["action"] {
  if (!variant.active) return "none";
  const adjustAllowed = !automatic || env.mode === "autopilot";
  if (rule?.autoAdjust && adjustAllowed && rec.recommendedPriceCents !== null && rec.recommendedPriceCents !== variant.priceCents) {
    return "adjust_price";
  }
  if (status === "negative_margin" && env.blockNegativeMargin) return "deactivate";
  if (rule?.autoDeactivate && BELOW_TARGET.includes(status)) return "deactivate";
  return "none";
}

/* ------------------------------------------------------------------ */
/* Laden                                                               */
/* ------------------------------------------------------------------ */

async function loadVariant(db: DbOrTx, variantId: string): Promise<{ variant: VariantPricingRow; product: ProductPricingRow }> {
  const id = z.uuid().safeParse(variantId);
  if (!id.success) throw new DomainError("variant_not_found", `Variante ${variantId} nicht gefunden`, { variantId });
  const rows = await db
    .select({ variant: variants, product: products })
    .from(variants)
    .innerJoin(products, eq(products.id, variants.productId))
    .where(eq(variants.id, id.data))
    .limit(1);
  const row = rows[0];
  if (!row) throw new DomainError("variant_not_found", `Variante ${variantId} nicht gefunden`, { variantId });
  return { variant: row.variant, product: row.product };
}

/** Versandkosten aus dem Kandidaten, aus dem ein Produkt uebernommen wurde (Feed-Angabe des Lieferanten). */
async function candidateShipping(db: DbOrTx, productIds: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (productIds.length === 0) return map;
  const rows = await db
    .select({ productId: productCandidates.importedProductId, shippingCents: productCandidates.shippingCents })
    .from(productCandidates)
    .where(and(inArray(productCandidates.importedProductId, productIds), isNotNull(productCandidates.shippingCents)));
  for (const row of rows) if (row.productId && row.shippingCents !== null) map.set(row.productId, row.shippingCents);
  return map;
}

/* ------------------------------------------------------------------ */
/* Vertragsfunktionen                                                  */
/* ------------------------------------------------------------------ */

export async function computeCost(variantId: string, opts?: { priceCents?: number }): Promise<PricingCostBreakdown> {
  const price = opts?.priceCents;
  if (price !== undefined && (!Number.isInteger(price) || price < 0 || price > 100_000_000)) {
    throw new DomainError("invalid_input", "Ungueltiger Preis", { priceCents: price });
  }
  const env = await loadPricingEnv();
  const db = await getDb();
  const { variant, product } = await loadVariant(db, variantId);
  const shipping = await candidateShipping(db, [product.id]);
  return evaluateWith(env, variant, product, shipping.get(product.id) ?? null, false, price).evaluation.cost;
}

export async function recommendPrice(variantId: string): Promise<PriceRecommendation> {
  return (await evaluateVariant(variantId)).recommendation;
}

export async function evaluateVariant(variantId: string): Promise<PricingEvaluation> {
  const env = await loadPricingEnv();
  const db = await getDb();
  const { variant, product } = await loadVariant(db, variantId);
  const shipping = await candidateShipping(db, [product.id]);
  return evaluateWith(env, variant, product, shipping.get(product.id) ?? null, false).evaluation;
}

/** Bewertung aller aktiven Varianten eines Produkts (ohne Aenderung) - z. B. fuer Publisher und Verwaltung. */
export async function evaluateProduct(productId: string): Promise<PricingEvaluation[]> {
  const result = await applyRules(productId, { dryRun: true });
  return result.evaluations;
}

/** true, wenn das Control Center die automatische Handlung erlaubt; nur "control_blocked" gilt als Sperre. */
async function controlAllows(kind: "price.adjust" | "product.deactivate", productId: string): Promise<boolean> {
  try {
    await assertAllowed(kind, { automatic: true, entity: "product", entityId: productId });
    return true;
  } catch (error) {
    if (error instanceof DomainError && error.code === "control_blocked") return false;
    throw error;
  }
}

export type ApplyRulesResult = { evaluations: PricingEvaluation[]; adjusted: number; deactivated: number; withdrawn: boolean };

export async function applyRules(productId: string, opts?: { dryRun?: boolean; actorId?: string | null }): Promise<ApplyRulesResult> {
  const env = await loadPricingEnv();
  return applyRulesWith(env, productId, { dryRun: opts?.dryRun ?? false, actorId: opts?.actorId ?? null, automatic: false });
}

async function applyRulesWith(
  env: PricingEnv,
  productId: string,
  opts: { dryRun: boolean; actorId: string | null; automatic: boolean },
): Promise<ApplyRulesResult> {
  const id = z.uuid().safeParse(productId);
  if (!id.success) throw new DomainError("product_not_found", `Produkt ${productId} nicht gefunden`, { productId });
  const db = await getDb();
  const productRows = await db.select().from(products).where(eq(products.id, id.data)).limit(1);
  const product = productRows[0];
  if (!product) throw new DomainError("product_not_found", `Produkt ${productId} nicht gefunden`, { productId });
  const variantRows = await db
    .select()
    .from(variants)
    .where(and(eq(variants.productId, product.id), eq(variants.active, true)))
    .orderBy(asc(variants.position), asc(variants.createdAt));
  const shipping = (await candidateShipping(db, [product.id])).get(product.id) ?? null;
  const evaluated = variantRows.map((v) => evaluateWith(env, v, product, shipping, opts.automatic));
  const evaluations = evaluated.map((e) => e.evaluation);

  if (opts.dryRun) {
    return {
      evaluations,
      adjusted: evaluations.filter((e) => e.action === "adjust_price").length,
      deactivated: evaluations.filter((e) => e.action === "deactivate").length,
      withdrawn: false,
    };
  }

  // Halbautomatik: Vorschlaege protokollieren statt Preise zu aendern.
  const proposals =
    opts.automatic && env.mode === "semi"
      ? evaluated.filter((e) => e.rule?.autoAdjust && e.evaluation.recommendation.recommendedPriceCents !== null && e.evaluation.recommendation.recommendedPriceCents !== e.variant.priceCents)
      : [];

  let adjusted = 0;
  let deactivated = 0;
  let withdrawn = false;
  const actorId = opts.actorId;
  if (evaluations.every((e) => e.action === "none") && proposals.length === 0) return { evaluations, adjusted, deactivated, withdrawn };

  // Automatische Laeufe (repriceAll) fragen vor jeder Aenderung das Control Center (Modus, Not-Aus).
  // Eine Sperre protokolliert assertAllowed als control_event; die Aktion entfaellt dann in diesem Lauf.
  const allowed = { adjust: true, deactivate: true };
  if (opts.automatic) {
    if (evaluations.some((e) => e.action === "adjust_price")) allowed.adjust = await controlAllows("price.adjust", product.id);
    if (evaluations.some((e) => e.action === "deactivate")) allowed.deactivate = await controlAllows("product.deactivate", product.id);
    if (!allowed.adjust && !allowed.deactivate && proposals.length === 0) return { evaluations, adjusted, deactivated, withdrawn };
  }

  await db.transaction(async (tx) => {
    for (const { evaluation, variant } of evaluated) {
      if (evaluation.action === "adjust_price" && !allowed.adjust) continue;
      if (evaluation.action === "deactivate" && !allowed.deactivate) continue;
      if (evaluation.action === "adjust_price" && evaluation.recommendation.recommendedPriceCents !== null) {
        const next = evaluation.recommendation.recommendedPriceCents;
        // Streichpreis unter dem neuen Preis waere irrefuehrend: entfernen.
        const compareAt = variant.compareAtCents !== null && variant.compareAtCents <= next ? null : variant.compareAtCents;
        const updated = await tx
          .update(variants)
          .set({ priceCents: next, compareAtCents: compareAt, updatedAt: new Date() })
          .where(and(eq(variants.id, variant.id), eq(variants.priceCents, variant.priceCents)))
          .returning({ id: variants.id });
        if (updated.length === 0) continue; // zwischenzeitlich geaendert - naechster Lauf bewertet neu
        // Omnibus: Preisaenderung in die Preis-Historie (gleicher tx).
        if (next !== variant.priceCents) await recordPriceChange(tx, variant.id, next, "pricing");
        adjusted++;
        const data = { variantId: variant.id, from: variant.priceCents, to: next, reasons: evaluation.recommendation.reasons, ruleId: evaluation.cost.ruleId, status: evaluation.status };
        await recordEvent({
          kind: "price.adjusted",
          severity: "info",
          message: `Preis angepasst: ${variant.priceCents} -> ${next} Cent`,
          data,
          entity: "product",
          entityId: product.id,
          actorId,
        }, tx);
        await writeAudit({ action: "pricing.price_adjusted", entity: "product", entityId: product.id, data, actorId }, tx);
      } else if (evaluation.action === "deactivate") {
        const updated = await tx
          .update(variants)
          .set({ active: false, updatedAt: new Date() })
          .where(and(eq(variants.id, variant.id), eq(variants.active, true)))
          .returning({ id: variants.id });
        if (updated.length === 0) continue;
        deactivated++;
        const data = { variantId: variant.id, status: evaluation.status, profitCents: evaluation.cost.profitCents, marginBp: evaluation.cost.marginBp, ruleId: evaluation.cost.ruleId };
        await recordEvent({
          kind: "variant.deactivated",
          severity: "warning",
          message: evaluation.status === "negative_margin" ? "Variante wegen negativem Deckungsbeitrag deaktiviert" : "Variante wegen verfehlter Mindestwerte deaktiviert",
          data,
          entity: "product",
          entityId: product.id,
          actorId,
        }, tx);
        await writeAudit({ action: "pricing.variant_deactivated", entity: "product", entityId: product.id, data, actorId }, tx);
      }
    }
    for (const { evaluation, variant } of proposals) {
      await recordEvent({
        kind: "price.adjust_proposed",
        severity: "info",
        message: "Preisvorschlag (Halbautomatik): Freigabe in der Verwaltung",
        data: { variantId: variant.id, from: variant.priceCents, to: evaluation.recommendation.recommendedPriceCents, reasons: evaluation.recommendation.reasons },
        entity: "product",
        entityId: product.id,
        actorId: null,
      }, tx);
    }
    // Ein aktives Produkt ohne verkaufbare Variante wird zurueckgezogen (nicht verkaufen statt Verlust).
    if (deactivated > 0 && product.status === "active") {
      const sellable = await tx
        .select({ id: variants.id })
        .from(variants)
        .where(and(eq(variants.productId, product.id), eq(variants.active, true), gt(variants.priceCents, 0)))
        .limit(1);
      if (sellable.length === 0) {
        await tx.update(products).set({ status: "draft", updatedAt: new Date() }).where(eq(products.id, product.id));
        withdrawn = true;
        await recordEvent({
          kind: "product.withdrawn",
          severity: "warning",
          message: "Produkt zurueckgezogen: keine verkaufbare Variante mit ausreichendem Deckungsbeitrag",
          data: { reason: "pricing" },
          entity: "product",
          entityId: product.id,
          actorId,
        }, tx);
        await writeAudit({ action: "pricing.product_withdrawn", entity: "product", entityId: product.id, data: { reason: "pricing" }, actorId }, tx);
      }
    }
  });
  return { evaluations, adjusted, deactivated, withdrawn };
}

/** Job pricing.reprice: alle nicht archivierten (bzw. die genannten) Produkte bewerten und Regeln anwenden. */
export async function repriceAll(opts?: {
  productIds?: string[];
  dryRun?: boolean;
}): Promise<{ checked: number; adjusted: number; deactivated: number; unknown: number }> {
  const env = await loadPricingEnv();
  const db = await getDb();
  const ids = opts?.productIds?.filter((id) => z.uuid().safeParse(id).success);
  const rows = await db
    .select({ id: products.id })
    .from(products)
    .where(ids && ids.length > 0 ? and(inArray(products.id, ids), ne(products.status, "archived")) : ne(products.status, "archived"))
    .orderBy(asc(products.createdAt));
  const totals = { checked: 0, adjusted: 0, deactivated: 0, unknown: 0 };
  for (const row of rows) {
    const result = await applyRulesWith(env, row.id, { dryRun: opts?.dryRun ?? false, actorId: null, automatic: true });
    totals.checked += result.evaluations.length;
    totals.adjusted += result.adjusted;
    totals.deactivated += result.deactivated;
    totals.unknown += result.evaluations.filter((e) => e.status === "unknown").length;
  }
  return totals;
}

/**
 * Preisempfehlung fuer einen Produktentwurf ohne Variante (Kandidaten-Uebernahme im Product Finder).
 * Liefert null, wenn mangels Daten keine Empfehlung moeglich ist.
 */
export async function recommendPriceForDraft(input: {
  categoryId: string | null;
  supplierId: string | null;
  vatClass?: VatClass;
  costCents: number | null;
  shippingCents: number | null;
}): Promise<PriceRecommendation & { cost: PricingCostBreakdown | null }> {
  const env = await loadPricingEnv();
  const variant: VariantPricingRow = { id: "draft", productId: "draft", priceCents: 0, compareAtCents: null, costCents: input.costCents ?? 0, active: true };
  const product: ProductPricingRow = { id: "draft", status: "draft", categoryId: input.categoryId, supplierId: input.supplierId, vatClass: input.vatClass ?? "standard" };
  const { evaluation } = evaluateWith(env, variant, product, input.shippingCents, false);
  const price = evaluation.recommendation.recommendedPriceCents;
  const cost = price === null ? null : evaluateWith(env, variant, product, input.shippingCents, false, price).evaluation.cost;
  return { ...evaluation.recommendation, currentPriceCents: 0, cost };
}
