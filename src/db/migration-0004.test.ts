import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration 0004_nexora_integration: Datenuebernahme aus dem Altbestand (Storno-dedupeKey, Schlusssalden und
 * Freigaben aus control_events, Bildrechte-Map aus settings) und Unveraenderlichkeit von ledger_entries.
 * Ablauf: Migrationen bis 0003 anwenden, Altbestand anlegen, dann alle Migrationen anwenden.
 */

const MIGRATIONS = path.join(process.cwd(), "drizzle");
let client: PGlite;
let tmp: string;

type Journal = { entries: { tag: string }[] };

beforeAll(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), "nexora-mig-"));
  cpSync(MIGRATIONS, tmp, { recursive: true });
  const journalPath = path.join(tmp, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as Journal;
  const idx = journal.entries.findIndex((e) => e.tag === "0004_nexora_integration");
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

describe("Migration 0004_nexora_integration", () => {
  it("uebernimmt den Altbestand und sperrt danach UPDATE/DELETE auf ledger_entries", async () => {
    const one = async <T>(query: string, params: unknown[] = []) => (await client.query<T>(query, params)).rows[0] as T;

    const original = await one<{ id: string }>(
      `insert into ledger_entries (date, type, description, amount_cents, dedupe_key) values ('2025-01-10', 'other', 'Alt', -500, 'alt:1') returning id`,
    );
    const reversal = await one<{ id: string }>(
      `insert into ledger_entries (date, type, description, amount_cents, dedupe_key) values ('2025-01-10', 'other', 'Storno: Alt', 500, $1) returning id`,
      [`reversal:${original.id}`],
    );
    // Verwaister bzw. ungueltiger Storno-Schluessel darf die Migration nicht abbrechen.
    await client.query(`insert into ledger_entries (date, type, description, amount_cents, dedupe_key) values ('2025-01-11', 'other', 'kaputt', 1, 'reversal:kein-uuid')`);

    const imp = await one<{ id: string }>(`insert into bank_imports (filename, format, rows, account_iban) values ('alt.csv', 'csv', 1, 'IT00') returning id`);
    await client.query(`insert into control_events (kind, message, data, entity, entity_id) values ('bank.statement_balance', 'Saldo', $1, 'bank_import', $2)`, [
      JSON.stringify({ importId: imp.id, balanceCents: -1234, date: "2025-01-31", iban: "IT00" }),
      imp.id,
    ]);

    const product = await one<{ id: string }>(`insert into products (slug) values ('alt-produkt') returning id`);
    const other = await one<{ id: string }>(`insert into products (slug) values ('ohne-eintrag') returning id`);
    await client.query(`insert into settings (key, value) values ('compliance.image_rights', $1)`, [JSON.stringify({ [product.id]: "own", "kein-produkt": "own" })]);

    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS });

    expect(await one<{ reversal_of_id: string | null }>(`select reversal_of_id from ledger_entries where id = $1`, [reversal.id])).toEqual({
      reversal_of_id: original.id,
    });
    expect(await one<{ reversal_of_id: string | null }>(`select reversal_of_id from ledger_entries where dedupe_key = 'reversal:kein-uuid'`)).toEqual({ reversal_of_id: null });
    expect(await one(`select closing_balance_cents, closing_balance_date::text as d from bank_imports where id = $1`, [imp.id])).toEqual({
      closing_balance_cents: -1234,
      d: "2025-01-31",
    });
    expect(await one(`select image_rights from products where id = $1`, [product.id])).toEqual({ image_rights: "own" });
    expect(await one(`select image_rights from products where id = $1`, [other.id])).toEqual({ image_rights: "unknown" });

    await expect(client.query(`update ledger_entries set amount_cents = 0 where id = $1`, [original.id])).rejects.toThrow(/unveraenderlich/);
    await expect(client.query(`delete from ledger_entries where id = $1`, [original.id])).rejects.toThrow(/unveraenderlich/);
    await expect(client.query(`truncate ledger_entries`)).rejects.toThrow(/unveraenderlich/);
    // Einfuegen bleibt erlaubt.
    await client.query(`insert into ledger_entries (date, type, description, amount_cents, dedupe_key) values ('2025-02-01', 'other', 'Neu', -1, 'neu:1')`);
  });
});
