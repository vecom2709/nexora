import "server-only";
import path from "node:path";
import { mkdirSync } from "node:fs";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export { schema };
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
/** Transaktions-Handle; hat dieselbe Abfrage-API wie Db. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

type Holder = { db?: Db; close?: () => Promise<void>; pending?: Promise<Db> };
const g = globalThis as unknown as { __shopDb?: Holder };
const holder: Holder = (g.__shopDb ??= {});

async function connect(): Promise<Db> {
  const url = process.env.DATABASE_URL ?? "";
  if (url.startsWith("postgres://") || url.startsWith("postgresql://")) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const pool = new Pool({ connectionString: url, max: 10 });
    holder.close = () => pool.end();
    return drizzle(pool, { schema }) as unknown as Db;
  }
  // Eingebettetes PostgreSQL (PGlite): fuer lokale Entwicklung und Einzelplatzbetrieb.
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const dir = url.startsWith("pglite:") ? url.slice("pglite:".length) : path.join(process.cwd(), ".data", "pg");
  let client: InstanceType<typeof PGlite>;
  if (dir === "memory") client = new PGlite();
  else {
    mkdirSync(dir, { recursive: true });
    client = new PGlite(dir);
  }
  await client.waitReady;
  holder.close = () => client.close();
  return drizzle(client, { schema }) as unknown as Db;
}

/** Liefert die (einmalig aufgebaute) Datenbankverbindung. */
export async function getDb(): Promise<Db> {
  if (holder.db) return holder.db;
  holder.pending ??= connect().then((db) => {
    holder.db = db;
    return db;
  });
  return holder.pending;
}

/** Nur fuer Tests und Skripte: Verbindung ersetzen bzw. schliessen. */
export function setDbForTesting(db: Db, close?: () => Promise<void>): void {
  holder.db = db;
  holder.pending = Promise.resolve(db);
  holder.close = close;
}

export async function closeDb(): Promise<void> {
  const close = holder.close;
  holder.db = undefined;
  holder.pending = undefined;
  holder.close = undefined;
  if (close) await close();
}
