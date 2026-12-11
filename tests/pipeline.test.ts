import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { analysisResults, insights, jobs, notifications, productMatches, reports, scoreSnapshots, storeProducts, userPreferences } from "@/server/db/schema";
import { completeConnection, startConnection } from "@/server/integrations/connection";
import { enqueue } from "@/server/jobs/queue";
import { drain } from "@/server/jobs/worker";
import { schedule } from "@/server/jobs/handlers";
import { createCompetitor } from "@/server/competitors/service";
import { computeScore } from "@/server/analysis/score";
import { notify } from "@/server/notifications";
import { toPdf, toXlsx } from "@/server/reports/export";
import { createReport, type ReportPayload } from "@/server/reports/generate";
import { dispatch } from "@/server/api";
import { hmacSha256Base64 } from "@/server/lib/crypto";
import { FakeIdeasoft, ean13 } from "./fakes/ideasoft";
import { FakeShop } from "./fakes/shop";
import { makeStore, makeUser, resetDb } from "./helpers";

process.env.CRAWL_MIN_DELAY_MS = "0";
let fake: FakeIdeasoft;
let shop: FakeShop;

beforeAll(async () => {
  fake = await new FakeIdeasoft().start();
  shop = await new FakeShop().start();
});
afterAll(async () => {
  await fake.stop();
  await shop.stop();
});
beforeEach(async () => {
  await resetDb();
  fake.products.clear();
  fake.seedCatalog(40);
  shop.items.clear();
  // Sahte IdeaSoft ürünleri "Bosch Akülü Vidalama 18V Model-3" biçiminde; rakipte aynı barkodlu bir kısmı var
  for (const id of [1003, 1006, 1009, 1012, 1015]) {
    const p = fake.products.get(id)!;
    shop.add({ slug: `urun-${id}`, name: String(p.name), brand: String((p.brand as { name: string }).name), gtin: String(p.barcode), price: Math.round(Number(p.price1) * (id % 2 ? 0.85 : 1.2)), inStock: true });
  }
  shop.add({ slug: "baska-urun", name: "Bosch Akülü Vidalama 18V Model-999", brand: "Bosch", gtin: ean13("400000000099"), price: 900, inStock: true });
});

async function connected() {
  const { user, session } = await makeUser();
  const store = await makeStore(session.orgIds[0]);
  const { authorizeUrl } = await startConnection({ storeId: store.id, userId: user.id, apiHost: fake.host, clientId: "cid_test", clientSecret: "secret_test" });
  const loc = new URL((await fetch(authorizeUrl, { redirect: "manual" })).headers.get("location")!);
  await completeConnection({ state: loc.searchParams.get("state")!, code: loc.searchParams.get("code")!, userId: user.id });
  return { user, store };
}

describe("arka plan iş akışı", () => {
  it("senkron → rakip analizi → keşif → tarama → eşleştirme → fırsat → günlük özet", async () => {
    const { store } = await connected();
    await enqueue("store.sync", { storeId: store.id, payload: { mode: "full" }, dedupeKey: `sync:${store.id}` });
    // aynı anahtarla ikinci iş eklenmez
    const dup = await enqueue("store.sync", { storeId: store.id, payload: { mode: "full" }, dedupeKey: `sync:${store.id}` });
    expect((await db().select().from(jobs).where(eq(jobs.type, "store.sync"))).length).toBe(1);
    expect(dup.type).toBe("store.sync");
    const c = await createCompetitor(store.id, { website: shop.origin });
    await enqueue("competitor.analyze", { storeId: store.id, payload: { competitorId: c.id } });
    for (let i = 0; i < 3; i++) {
      await drain();
      await db().execute(sql`update jobs set run_at = now() where status = 'queued'`); // gecikmeli zincir işleri
    }
    await drain();
    const all = await db().select().from(jobs);
    const failed = all.filter((j) => j.status !== "done");
    expect(failed.map((f) => `${f.type}: ${f.lastError}`)).toEqual([]);
    expect(all.map((j) => j.type)).toEqual(expect.arrayContaining(["store.sync", "competitor.analyze", "competitor.discover", "competitor.scan", "matching.run", "insights.generate"]));
    const n = await db().select({ n: sql<number>`count(*)::int` }).from(storeProducts).where(eq(storeProducts.storeId, store.id));
    expect(n[0].n).toBe(40);
    const m = await db().select().from(productMatches).where(and(eq(productMatches.storeId, store.id), eq(productMatches.method, "barcode")));
    expect(m.length).toBe(5);
    const ins = await db().select().from(insights).where(eq(insights.storeId, store.id));
    expect(ins.some((i) => i.category === "price" && i.kind === "threat")).toBe(true);
    expect(ins.some((i) => i.category === "price" && i.kind === "opportunity")).toBe(true);
    expect((await db().select().from(scoreSnapshots).where(eq(scoreSnapshots.storeId, store.id))).length).toBeGreaterThan(0);
    // İlk senkron bildirimi
    expect((await db().select().from(notifications).where(eq(notifications.storeId, store.id))).some((x) => x.title.includes("İlk senkronizasyon"))).toBe(true);

    await enqueue("ai.dailySummary", { storeId: store.id });
    await drain();
    const sum = await db().select().from(analysisResults).where(and(eq(analysisResults.storeId, store.id), eq(analysisResults.type, "daily_summary")));
    expect(sum[0].source).toBe("rules"); // AI anahtarı yok → kurala dayalı, açıkça işaretli
    expect(String((sum[0].payload as { text: string }).text)).toMatch(/rakip hareketi|karşılaştırılan/i);
  });

  it("rekabet puanı veri yoksa sıfır değil 'veri yetersiz' der", async () => {
    const { store } = await connected();
    const s = await computeScore(store.id);
    expect(s.overall).toBeNull();
    expect(s.components.every((c) => c.status === "insufficient_data" && c.score === null)).toBe(true);
  });

  it("zamanlayıcı bağlı mağazalar için senkron ve rakip taraması planlar", async () => {
    const { store } = await connected();
    const c = await createCompetitor(store.id, { website: shop.origin });
    await db().execute(sql`update competitors set status = 'active' where id = ${c.id}`);
    await schedule(new Date());
    const types = (await db().select().from(jobs)).map((j) => j.type);
    expect(types).toContain("store.sync");
    expect(types).toContain("competitor.scan");
    await schedule(new Date());
    expect((await db().select().from(jobs).where(eq(jobs.type, "store.sync"))).length).toBe(1);
  });

  it("IdeaSoft webhook: imza doğrulanır, geçerli olay artımlı senkron kuyruğa ekler", async () => {
    const { store } = await connected();
    const body = JSON.stringify({ "product/update": { id: 1001, price1: 1 }, domain: fake.host, subDomain: "x" });
    const bad = await dispatch(new Request("http://localhost/api/webhooks/ideasoft", { method: "POST", body, headers: { "x-ideashop-hmac-sha256": "yanlis" } }), "/webhooks/ideasoft");
    expect(bad.status).toBe(401);
    const ok = await dispatch(new Request("http://localhost/api/webhooks/ideasoft", { method: "POST", body, headers: { "x-ideashop-hmac-sha256": hmacSha256Base64(body, "secret_test") } }), "/webhooks/ideasoft");
    expect(ok.status).toBe(200);
    await drain({ types: ["webhook.process"] });
    const j = await db().select().from(jobs).where(and(eq(jobs.storeId, store.id), eq(jobs.type, "store.sync")));
    expect(j.length).toBe(1);
  });

  it("raporlar üretilir; PDF ve Excel dosyaları geçerli", async () => {
    const { store, user } = await connected();
    for (const type of ["weekly_competition", "competitor_comparison", "product_prices", "seo", "campaigns", "category_comparison", "price_history", "product_opportunities", "ai_strategy", "monthly_store", "daily_moves"] as const) {
      const r = await createReport(store.id, type, user.id);
      await enqueue("report.generate", { storeId: store.id, payload: { reportId: r.id } });
    }
    await drain();
    const rs = await db().select().from(reports).where(eq(reports.storeId, store.id));
    expect(rs.every((r) => r.status === "ready")).toBe(true);
    const p = rs[0].payload as unknown as ReportPayload;
    const pdf = await toPdf(p);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    const xlsx = await toXlsx(p);
    expect(xlsx.subarray(0, 2).toString()).toBe("PK");
  });

  it("bildirim tercihi: kullanıcı türü kapatırsa yazılmaz; kritik her zaman yazılır; aynı anahtar tekrar yazılmaz", async () => {
    const { store, user } = await connected();
    await db().update(userPreferences).set({ notificationPrefs: { campaign: false } }).where(eq(userPreferences.userId, user.id));
    expect(await notify(store.id, { type: "campaign", title: "Kampanya" })).toBeNull();
    expect(await notify(store.id, { type: "campaign", severity: "critical", title: "Kritik kampanya" })).not.toBeNull();
    expect(await notify(store.id, { type: "price_change", title: "Fiyat", dedupeKey: "k1" })).not.toBeNull();
    expect(await notify(store.id, { type: "price_change", title: "Fiyat", dedupeKey: "k1" })).toBeNull();
  });
});
