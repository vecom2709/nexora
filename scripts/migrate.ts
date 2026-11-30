import { runMigrations } from "../src/db/migrate";
import { closeDb } from "../src/db/index";

runMigrations()
  .then(async () => {
    console.log("Migrationen angewendet.");
    await closeDb();
  })
  .catch(async (err) => {
    console.error(err);
    await closeDb();
    process.exit(1);
  });
