import "server-only";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export { schema };
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
/** Transaktions-Handle; hat dieselbe Abfrage-API wie Db. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

type Driver = "pglite" | "pg";
type Holder = { db?: Db; driver?: Driver; close?: () => Promise<void>; pending?: Promise<Db>; warned?: Set<string> };
const g = globalThis as unknown as { __shopDb?: Holder; __shopDbTxScope?: AsyncLocalStorage<true> };
const holder: Holder = (g.__shopDb ??= {});

/**
 * Markiert den asynchronen Kontext einer offenen Transaktion. Regel: innerhalb von db.transaction(...)
 * wird ausschliesslich das uebergebene `tx` verwendet - kein getDb(), kein getSettings().
 * PGlite hat genau eine Verbindung; ein zweiter Zugriff wuerde endlos auf die eigene Transaktion warten.
 * Mit einem Verbindungspool liefe er ausserhalb der Transaktion (nicht atomar).
 */
const txScope: AsyncLocalStorage<true> = (g.__shopDbTxScope ??= new AsyncLocalStorage<true>());

/** true, wenn der aktuelle Aufruf innerhalb einer offenen Transaktion laeuft. */
export function isInTransaction(): boolean {
  return txScope.getStore() === true;
}

const GUARDED = Symbol.for("shop.db.guarded");

/** Umschliesst db.transaction, damit getDb() Aufrufe innerhalb der Transaktion erkennt. */
function guardTransactions(db: Db): Db {
  const target = db as unknown as { transaction: (...args: unknown[]) => Promise<unknown>; [GUARDED]?: true };
  if (target[GUARDED]) return db;
  const original = target.transaction.bind(target);
  target.transaction = (fn: unknown, ...rest: unknown[]) =>
    original((tx: unknown) => txScope.run(true, () => (fn as (tx: unknown) => Promise<unknown>)(tx)), ...rest);
  target[GUARDED] = true;
  return db;
}

async function connect(): Promise<Db> {
  const url = process.env.DATABASE_URL ?? "";
  if (url.startsWith("postgres://") || url.startsWith("postgresql://")) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const pool = new Pool({ connectionString: url, max: 10 });
    holder.close = () => pool.end();
    holder.driver = "pg";
    return guardTransactions(drizzle(pool, { schema }) as unknown as Db);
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
  holder.driver = "pglite";
  return guardTransactions(drizzle(client, { schema }) as unknown as Db);
}

/**
 * Verstoss gegen die Transaktionsregel behandeln: Mit PGlite (und in Tests) wird sofort ein Fehler
 * geworfen, weil der Zugriff sonst haengen bliebe. Mit PostgreSQL-Pool wird der Verstoss je Aufrufstelle
 * einmal protokolliert (der Zugriff liefe ausserhalb der Transaktion).
 */
function onAccessInsideTransaction(): void {
  const message =
    "getDb() wurde innerhalb einer offenen Transaktion aufgerufen. In db.transaction(...) nur das uebergebene tx verwenden " +
    "(Einstellungen und andere Lesezugriffe vor der Transaktion ausfuehren).";
  if (holder.driver !== "pg" || process.env.NODE_ENV === "test") throw new Error(message);
  const stack = new Error(message).stack ?? message;
  const site = stack.split("\n").slice(3, 5).join("|");
  holder.warned ??= new Set();
  if (!holder.warned.has(site)) {
    holder.warned.add(site);
    console.error(stack);
  }
}

/** Liefert die (einmalig aufgebaute) Datenbankverbindung. Nicht innerhalb einer offenen Transaktion aufrufen. */
export async function getDb(): Promise<Db> {
  if (isInTransaction()) onAccessInsideTransaction();
  if (holder.db) return holder.db;
  holder.pending ??= connect().then((db) => {
    holder.db = db;
    return db;
  });
  return holder.pending;
}

/** Nur fuer Tests und Skripte: Verbindung ersetzen bzw. schliessen. */
export function setDbForTesting(db: Db, close?: () => Promise<void>): void {
  holder.db = guardTransactions(db);
  holder.driver = "pglite";
  holder.pending = Promise.resolve(holder.db);
  holder.close = close;
}

export async function closeDb(): Promise<void> {
  const close = holder.close;
  holder.db = undefined;
  holder.driver = undefined;
  holder.pending = undefined;
  holder.close = undefined;
  if (close) await close();
}
