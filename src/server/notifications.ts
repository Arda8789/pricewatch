/**
 * Bildirim motoru. Bugün yalnızca uygulama içi kanal var; `CHANNELS` dizisine e-posta / Slack / WhatsApp gibi
 * yeni kanallar aynı arayüzle eklenebilir. Kullanıcının bildirim tercihleri (türe göre açık/kapalı) dikkate alınır.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { memberships, notifications, stores, userPreferences } from "./db/schema";

export const NOTIFICATION_TYPES = {
  price_change: "Fiyat değişikliği",
  competitor_move: "Rakip hareketi",
  new_product: "Yeni ürün",
  stock_change: "Stok değişikliği",
  campaign: "Kampanya",
  score_change: "Rekabet puanı değişikliği",
  opportunity: "AI fırsatları",
  threat: "Kritik tehditler",
  report: "Yeni rapor",
  task: "Görevler",
  system: "Sistem ve bağlantı",
} as const;

export type NotificationType = keyof typeof NOTIFICATION_TYPES;

export type NotificationInput = {
  type: NotificationType;
  severity?: "info" | "success" | "warning" | "critical";
  title: string;
  body?: string;
  link?: string;
  dedupeKey?: string;
};

type Channel = { key: string; deliver(storeId: string, n: NotificationInput): Promise<void> };

/** Gelecekte eklenecek kanallar (e-posta vb.) buraya. Uygulama içi kanal veritabanı kaydının kendisidir. */
const CHANNELS: Channel[] = [];

/** Mağazanın hiçbir kullanıcısı bu türü kapatmamışsa bildirimi yazar. Sistem ve kritik bildirimler kapatılamaz. */
export async function notify(storeId: string, n: NotificationInput) {
  if (n.type !== "system" && n.severity !== "critical") {
    const store = await db().query.stores.findFirst({ where: eq(stores.id, storeId), columns: { orgId: true } });
    if (store) {
      const members = await db().select({ userId: memberships.userId }).from(memberships).where(eq(memberships.orgId, store.orgId));
      if (members.length) {
        const prefs = await db().select().from(userPreferences).where(inArray(userPreferences.userId, members.map((m) => m.userId)));
        const allOff = prefs.length === members.length && prefs.every((p) => p.notificationPrefs?.[n.type] === false);
        if (allOff) return null;
      }
    }
  }
  const values = {
    storeId,
    type: n.type,
    severity: n.severity ?? "info",
    title: n.title.slice(0, 200),
    body: n.body?.slice(0, 2000) ?? null,
    link: n.link ?? null,
    dedupeKey: n.dedupeKey ?? null,
  };
  const rows = n.dedupeKey
    ? await db().insert(notifications).values(values).onConflictDoNothing({ target: [notifications.storeId, notifications.dedupeKey] }).returning()
    : await db().insert(notifications).values(values).returning();
  if (rows.length) for (const ch of CHANNELS) await ch.deliver(storeId, n).catch(() => undefined);
  return rows[0] ?? null;
}

export async function markRead(storeId: string, ids: string[] | "all") {
  const where = ids === "all" ? eq(notifications.storeId, storeId) : and(eq(notifications.storeId, storeId), inArray(notifications.id, ids));
  await db().update(notifications).set({ readAt: new Date() }).where(where);
}
