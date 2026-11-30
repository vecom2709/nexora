import path from "node:path";
import { getDb } from "./index";

/** Wendet alle ausstehenden Migrationen aus ./drizzle an (idempotent). */
export async function runMigrations(folder = path.join(process.cwd(), "drizzle")): Promise<void> {
  const db = await getDb();
  const url = process.env.DATABASE_URL ?? "";
  if (url.startsWith("postgres://") || url.startsWith("postgresql://")) {
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(db as never, { migrationsFolder: folder });
  } else {
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: folder });
  }
}
