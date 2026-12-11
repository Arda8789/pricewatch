import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "../env";
import * as schema from "./schema";

export type DB = NodePgDatabase<typeof schema>;

const g = globalThis as unknown as { __pwPool?: Pool; __pwDb?: DB };

export function pool(): Pool {
  if (!g.__pwPool) {
    g.__pwPool = new Pool({ connectionString: env().DATABASE_URL, max: Number(process.env.DB_POOL_MAX || (process.env.VERCEL ? 3 : 10)) });
    g.__pwPool.on("error", (e) => console.error("[db] pool error", e.message));
  }
  return g.__pwPool;
}

export function db(): DB {
  if (!g.__pwDb) g.__pwDb = drizzle(pool(), { schema });
  return g.__pwDb;
}

export async function closeDb() {
  if (g.__pwPool) await g.__pwPool.end();
  g.__pwPool = undefined;
  g.__pwDb = undefined;
}

export { schema };
