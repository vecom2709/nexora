import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { categories, pricingRules, products, suppliers, productCandidates, users, wishlists } from "@/db/schema";

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
});

const NEW_TABLES = [
  "pricing_rules",
  "product_candidates",
  "wishlists",
  "wishlist_items",
  "product_reviews",
  "support_tickets",
  "ticket_messages",
  "return_requests",
  "return_request_items",
  "faq_entries",
  "control_events",
  "payouts",
  "stripe_balance_snapshots",
  "disputes",
  "bank_imports",
  "bank_transactions",
  "accounting_periods",
  "expense_revisions",
  "tax_deadlines",
  "f24_drafts",
  "marketing_consents",
  "abandoned_cart_notices",
  "campaigns",
  "content_drafts",
  "error_events",
  "backup_runs",
];

async function rejects(promise: Promise<unknown>): Promise<boolean> {
  try {
    await promise;
    return false;
  } catch {
    return true;
  }
}

describe("Migration 0003_nexora", () => {
  it("legt alle neuen Tabellen an", async () => {
    const result = await db.execute<{ table_name: string }>(sql`select table_name from information_schema.tables where table_schema = 'public'`);
    const rows = (result as unknown as { rows: { table_name: string }[] }).rows;
    const tables = new Set(rows.map((r) => r.table_name));
    for (const table of NEW_TABLES) expect(tables.has(table), table).toBe(true);
  });

  it("neue Rollen und Produktfelder mit sicheren Standardwerten", async () => {
    const [owner] = await db.insert(users).values({ email: "owner@example.com", role: "owner", adminLocale: "it" }).returning();
    expect(owner).toMatchObject({ role: "owner", adminLocale: "it", preferredLocale: null });
    const [product] = await db.insert(products).values({ slug: "neu" }).returning();
    expect(product).toMatchObject({ complianceStatus: "missing", approvalState: "none", complianceIssues: [], opportunityScore: null, ceMarking: null });
    expect(await rejects(db.insert(products).values({ slug: "zu-hoch", opportunityScore: 101 }))).toBe(true);
  });

  it("Pruefregeln: Preisregel-Geltungsbereich, Score-Bereich, Wunschlisten-Eigentuemer", async () => {
    const [category] = await db.insert(categories).values({ slug: "kat" }).returning();
    expect(await rejects(db.insert(pricingRules).values({ scope: "category" }))).toBe(true);
    expect(await rejects(db.insert(pricingRules).values({ scope: "global", categoryId: category!.id }))).toBe(true);
    const [rule] = await db.insert(pricingRules).values({ scope: "category", categoryId: category!.id }).returning();
    expect(rule).toMatchObject({ rounding: "none", autoAdjust: false, autoDeactivate: false, paymentFeeBp: null });

    const [supplier] = await db.insert(suppliers).values({ code: "S1", name: "Lieferant" }).returning();
    await db.insert(productCandidates).values({ supplierId: supplier!.id, supplierSku: "A1", title: "Artikel" });
    expect(await rejects(db.insert(productCandidates).values({ supplierId: supplier!.id, supplierSku: "A1", title: "Doppelt" }))).toBe(true);
    expect(await rejects(db.insert(productCandidates).values({ supplierId: supplier!.id, supplierSku: "A2", title: "X", score: -1 }))).toBe(true);

    expect(await rejects(db.insert(wishlists).values({}))).toBe(true);
  });
});
