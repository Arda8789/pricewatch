/** Veritabanı göçlerini uygular: npm run db:migrate */
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { closeDb, db } from "../src/server/db";

async function main() {
  await migrate(db(), { migrationsFolder: "./drizzle" });
  console.log("Veritabanı güncel.");
  await closeDb();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
