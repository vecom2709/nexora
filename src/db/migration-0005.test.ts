import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration 0005_price_history: Tabelle price_history (Omnibus) mit Erstbefuellung aus variants.price_cents
 * (source 'initial'), CHECK auf source und Loeschweitergabe von variants.
 */

const MIGRATIONS = path.join(process.cwd(), "drizzle");
let client: PGlite;
let tmp: string;

type Journal = { entries: { tag: string }[] };

beforeAll(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), "nexora-mig5-"));
  cpSync(MIGRATIONS, tmp, { recursive: true });
  const journalPath = path.join(tmp, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as Journal;
  const idx = journal.entries.findIndex((e) => e.tag === "0005_price_history");
  expect(idx).toBeGreaterThan(0);
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, idx) }));

  client = new PGlite();
  await client.waitReady;
  await migrate(drizzle(client), { migrationsFolder: tmp });
});

afterAll(async () => {
  await client?.close();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe("Migration 0005_price_history", () => {
  it("befuellt die Historie mit dem aktuellen Preis jeder Variante (initial) und erzwingt gueltige Quellen", async () => {
    const one = async <T>(query: string, params: unknown[] = []) => (await client.query<T>(query, params)).rows[0] as T;
    const product = await one<{ id: string }>(`insert into products (slug) values ('alt') returning id`);
    const a = await one<{ id: string }>(`insert into variants (product_id, sku, price_cents) values ($1, 'A', 2990) returning id`, [product.id]);
    const b = await one<{ id: string }>(`insert into variants (product_id, sku, price_cents) values ($1, 'B', 1500) returning id`, [product.id]);

    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS });

    const rows = (await client.query<{ variant_id: string; price_cents: number; source: string }>(`select variant_id, price_cents, source from price_history order by price_cents`)).rows;
    expect(rows).toEqual([
      { variant_id: b.id, price_cents: 1500, source: "initial" },
      { variant_id: a.id, price_cents: 2990, source: "initial" },
    ]);

    await expect(client.query(`insert into price_history (variant_id, price_cents, source) values ($1, 100, 'manuell')`, [a.id])).rejects.toThrow();
    await client.query(`delete from variants where id = $1`, [a.id]);
    expect((await client.query(`select 1 from price_history where variant_id = $1`, [a.id])).rows).toHaveLength(0);
  });
});
