/**
 * Kiracı (mağaza) izolasyonu. Mağazaya ait her API isteği önce buradan geçer:
 * kullanıcı, mağazanın bağlı olduğu organizasyonun üyesi değilse 404 döner (mağazanın varlığı da sızdırılmaz).
 */
import { and, eq, inArray } from "drizzle-orm";
import type { Session } from "./auth";
import { db } from "./db";
import { stores } from "./db/schema";
import { notFound } from "./lib/errors";

export type Store = typeof stores.$inferSelect;

export async function requireStore(session: Session, storeId: string): Promise<Store> {
  if (!/^[0-9a-f-]{36}$/i.test(storeId) || !session.orgIds.length) throw notFound("Mağaza bulunamadı.");
  const s = await db().query.stores.findFirst({ where: and(eq(stores.id, storeId), inArray(stores.orgId, session.orgIds)) });
  if (!s) throw notFound("Mağaza bulunamadı.");
  return s;
}

export async function listStores(session: Session): Promise<Store[]> {
  if (!session.orgIds.length) return [];
  return db().select().from(stores).where(inArray(stores.orgId, session.orgIds)).orderBy(stores.createdAt);
}
