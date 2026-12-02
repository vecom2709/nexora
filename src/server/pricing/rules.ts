import "server-only";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { categories, pricingRules } from "@/db/schema";
import { DomainError } from "@/server/contracts";

export type PricingRule = typeof pricingRules.$inferSelect;

const bp = z.number().int().min(0).max(10_000);
const cents = z.number().int().min(0).max(100_000_000);

const ruleFields = {
  name: z
    .string()
    .trim()
    .max(120)
    .nullable()
    .transform((v) => (v === null || v === "" ? null : v)),
  scope: z.enum(["global", "category"]),
  categoryId: z.uuid().nullable(),
  minProfitCents: cents.nullable(),
  minMarginBp: bp.nullable(),
  maxPriceCents: z.number().int().min(1).max(100_000_000).nullable(),
  targetMarginBp: z.number().int().min(0).max(9_900).nullable(),
  rounding: z.enum(["none", "x90", "x99", "x00"]),
  paymentFeeBp: bp.nullable(),
  paymentFeeFixedCents: cents.nullable(),
  returnRateBp: bp.nullable(),
  adCostBp: bp.nullable(),
  otherCostBp: bp.nullable(),
  autoAdjust: z.boolean(),
  autoDeactivate: z.boolean(),
  priority: z.number().int().min(-1000).max(1000),
  active: z.boolean(),
  notes: z
    .string()
    .trim()
    .max(2000)
    .nullable()
    .transform((v) => (v === null || v === "" ? null : v)),
};

export const pricingRuleInputSchema = z.object(ruleFields);
export type PricingRuleInput = z.input<typeof pricingRuleInputSchema>;

function assertConsistent(data: z.output<typeof pricingRuleInputSchema>): void {
  if (data.scope === "global" && data.categoryId !== null) {
    throw new DomainError("pricing_rule_invalid", "Eine globale Regel hat keine Kategorie", { field: "categoryId" });
  }
  if (data.scope === "category" && data.categoryId === null) {
    throw new DomainError("pricing_rule_invalid", "Eine Kategorie-Regel braucht eine Kategorie", { field: "categoryId" });
  }
  if (data.targetMarginBp !== null && data.minMarginBp !== null && data.targetMarginBp < data.minMarginBp) {
    throw new DomainError("pricing_rule_invalid", "Die Zielmarge liegt unter der Mindestmarge", { field: "targetMarginBp" });
  }
  const shares = [data.paymentFeeBp, data.returnRateBp, data.adCostBp, data.otherCostBp].reduce<number>((s, v) => s + (v ?? 0), 0);
  if (shares + (data.targetMarginBp ?? 0) >= 10_000) {
    throw new DomainError("pricing_rule_invalid", "Kostenanteile und Zielmarge ergeben zusammen 100 % oder mehr", { field: "targetMarginBp" });
  }
}

async function assertCategory(db: DbOrTx, categoryId: string | null): Promise<void> {
  if (!categoryId) return;
  const rows = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId)).limit(1);
  if (rows.length === 0) throw new DomainError("category_not_found", `Kategorie ${categoryId} nicht gefunden`, { categoryId });
}

export async function listPricingRules(): Promise<PricingRule[]> {
  const db = await getDb();
  return db.select().from(pricingRules).orderBy(asc(pricingRules.scope), desc(pricingRules.priority), asc(pricingRules.createdAt));
}

export async function getPricingRule(ruleId: string): Promise<PricingRule> {
  const id = z.uuid().parse(ruleId);
  const db = await getDb();
  const rows = await db.select().from(pricingRules).where(eq(pricingRules.id, id)).limit(1);
  const rule = rows[0];
  if (!rule) throw new DomainError("pricing_rule_not_found", `Preisregel ${id} nicht gefunden`, { ruleId: id });
  return rule;
}

export async function createPricingRule(input: PricingRuleInput): Promise<PricingRule> {
  const data = pricingRuleInputSchema.parse(input);
  assertConsistent(data);
  const db = await getDb();
  await assertCategory(db, data.categoryId);
  const [row] = await db.insert(pricingRules).values(data).returning();
  if (!row) throw new Error("Preisregel konnte nicht angelegt werden");
  return row;
}

export async function updatePricingRule(ruleId: string, input: PricingRuleInput): Promise<{ before: PricingRule; after: PricingRule }> {
  const before = await getPricingRule(ruleId);
  const data = pricingRuleInputSchema.parse(input);
  assertConsistent(data);
  const db = await getDb();
  await assertCategory(db, data.categoryId);
  const [after] = await db
    .update(pricingRules)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(pricingRules.id, before.id))
    .returning();
  if (!after) throw new DomainError("pricing_rule_not_found", `Preisregel ${before.id} nicht gefunden`, { ruleId: before.id });
  return { before, after };
}

export async function deletePricingRule(ruleId: string): Promise<PricingRule> {
  const rule = await getPricingRule(ruleId);
  const db = await getDb();
  await db.delete(pricingRules).where(eq(pricingRules.id, rule.id));
  return rule;
}

/* ------------------------------------------------------------------ */
/* Aufloesung                                                          */
/* ------------------------------------------------------------------ */

export type RuleIndex = {
  rules: PricingRule[];
  /** categoryId -> parentId (fuer die Suche in Oberkategorien). */
  parents: Map<string, string | null>;
};

export async function loadRuleIndex(db: DbOrTx): Promise<RuleIndex> {
  const [rules, cats] = await Promise.all([
    db.select().from(pricingRules).where(and(eq(pricingRules.active, true))),
    db.select({ id: categories.id, parentId: categories.parentId }).from(categories),
  ]);
  return { rules, parents: new Map(cats.map((c) => [c.id, c.parentId])) };
}

/**
 * Massgebliche Regel fuer eine Kategorie: Kategorie-Regeln (eigene Kategorie, dann Oberkategorien) vor globalen
 * Regeln; innerhalb davon gewinnt die hoechste Prioritaet, bei Gleichstand die naehere Kategorie, dann die neuere Regel.
 */
export function resolveRule(index: RuleIndex, categoryId: string | null): PricingRule | null {
  const chain: string[] = [];
  const seen = new Set<string>();
  let current = categoryId;
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = index.parents.get(current) ?? null;
  }
  const byNewest = (a: PricingRule, b: PricingRule) => b.updatedAt.getTime() - a.updatedAt.getTime();
  const categoryRules = index.rules
    .filter((r) => r.scope === "category" && r.categoryId !== null && chain.includes(r.categoryId))
    .sort((a, b) => b.priority - a.priority || chain.indexOf(a.categoryId ?? "") - chain.indexOf(b.categoryId ?? "") || byNewest(a, b));
  if (categoryRules[0]) return categoryRules[0];
  const globalRules = index.rules.filter((r) => r.scope === "global").sort((a, b) => b.priority - a.priority || byNewest(a, b));
  return globalRules[0] ?? null;
}
