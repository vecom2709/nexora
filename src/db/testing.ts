import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema";
import { closeDb, setDbForTesting, type Db } from "./index";

/**
 * Erzeugt eine frische In-Memory-PostgreSQL-Datenbank mit vollstaendigem Schema
 * und setzt sie als globale Verbindung (getDb()). In Tests in beforeAll/beforeEach aufrufen
 * und in afterAll `closeDb()`.
 */
export async function createTestDb(): Promise<Db> {
  await closeDb();
  const client = new PGlite();
  await client.waitReady;
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  setDbForTesting(db as unknown as Db, () => client.close());
  return db as unknown as Db;
}

export { closeDb };
