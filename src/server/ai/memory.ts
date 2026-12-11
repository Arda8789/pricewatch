/**
 * Mağazaya özel AI hafızası. Her mağazanın hafızası yalnızca kendi store_id'siyle okunur/yazılır (izole).
 * Türler: preference (tercih), goal (hedef), fact (mağaza bilgisi), decision (kabul/ret kararları), competitor_note.
 */
import { and, desc, eq } from "drizzle-orm";
import { db } from "../db";
import { aiMemory, stores } from "../db/schema";

export const MEMORY_KINDS = { preference: "Tercih", goal: "Hedef", fact: "Mağaza bilgisi", decision: "Karar", competitor_note: "Rakip notu" } as const;
export type MemoryKind = keyof typeof MEMORY_KINDS;

export async function listMemory(storeId: string, includeInactive = false) {
  return db()
    .select()
    .from(aiMemory)
    .where(includeInactive ? eq(aiMemory.storeId, storeId) : and(eq(aiMemory.storeId, storeId), eq(aiMemory.active, true)))
    .orderBy(desc(aiMemory.importance), desc(aiMemory.updatedAt))
    .limit(300);
}

export async function addMemory(storeId: string, kind: MemoryKind, content: string, source: "user" | "ai" | "system", importance = 3) {
  const text = content.trim().slice(0, 1000);
  const existing = (await listMemory(storeId)).find((m) => m.content.toLocaleLowerCase("tr") === text.toLocaleLowerCase("tr"));
  if (existing) return existing;
  const [m] = await db().insert(aiMemory).values({ storeId, kind, content: text, source, importance }).returning();
  return m;
}

export async function setMemoryActive(storeId: string, id: string, active: boolean) {
  await db().update(aiMemory).set({ active, updatedAt: new Date() }).where(and(eq(aiMemory.storeId, storeId), eq(aiMemory.id, id)));
}

/** Modele verilecek hafıza metni: mağaza ayarları + aktif kayıtlar (karar kayıtlarının en yenileri). */
export async function memoryContext(storeId: string): Promise<string> {
  const store = await db().query.stores.findFirst({ where: eq(stores.id, storeId) });
  const mem = await listMemory(storeId);
  const s = store?.settings ?? {};
  const lines: string[] = [];
  lines.push(`Mağaza: ${store?.name} (${store?.domain}), platform: ${store?.platform}.`);
  const strat = { profit: "kârlılık öncelikli", balanced: "dengeli", competitive: "rekabet (fiyat) öncelikli" }[s.pricingStrategy ?? "balanced"];
  lines.push(`Fiyat stratejisi ayarı: ${strat}. Minimum marj: %${s.minMarginPct ?? 10}.${s.targetMarginPct ? ` Hedef marj: %${s.targetMarginPct}.` : ""}`);
  const byKind = (k: MemoryKind, max: number) => mem.filter((m) => m.kind === k).slice(0, max);
  for (const k of ["preference", "goal", "fact", "competitor_note"] as MemoryKind[]) {
    const items = byKind(k, 30);
    if (items.length) lines.push(`${MEMORY_KINDS[k]}:\n${items.map((m) => `- ${m.content}`).join("\n")}`);
  }
  const decisions = byKind("decision", 15);
  if (decisions.length) lines.push(`Geçmiş kararlar (en yeniler):\n${decisions.map((m) => `- ${m.content}`).join("\n")}`);
  return lines.join("\n\n");
}
