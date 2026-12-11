import { sql } from "drizzle-orm";
import { db } from "@/server/db";
import { registerUser, createSession, getSession } from "@/server/auth";
import { stores } from "@/server/db/schema";

export async function resetDb() {
  const r = await db().execute(sql`select tablename from pg_tables where schemaname='public' and tablename <> '__drizzle_migrations'`);
  const names = (r.rows as { tablename: string }[]).map((x) => `"${x.tablename}"`).join(", ");
  if (names) await db().execute(sql.raw(`truncate ${names} restart identity cascade`));
}

let n = 0;
export async function makeUser(name = "Test Kullanıcı") {
  const email = `u${Date.now()}_${++n}@test.local`;
  const u = await registerUser({ name, email, password: "parola-123456" });
  const s = await createSession(u.id);
  const session = (await getSession(s.token))!;
  return { user: u, session, token: s.token, csrf: s.csrfToken };
}

export async function makeStore(orgId: string, domain = "ustapazar.test", name = "Test Mağaza") {
  const [s] = await db().insert(stores).values({ orgId, name, domain }).returning();
  return s;
}
