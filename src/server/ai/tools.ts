/**
 * PriceWatch AI araçları. Her araç yalnızca çağrının yapıldığı mağazanın (storeId) verisine erişir.
 * Araçlar okuma amaçlıdır; `create_action_task` yalnızca onay bekleyen bir öneri ekler, `save_memory` hafızaya yazar.
 * Mağazaya (IdeaSoft) yazan hiçbir AI aracı yoktur.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { and, desc, eq, gte, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { campaigns, competitorProducts, competitors, insights, marketEvents, storeIntegrations, storeProducts, stores } from "../db/schema";
import { contentComparison, missingProducts, reviewSummary, auditProductContent } from "../analysis/content";
import { computeScore } from "../analysis/score";
import { dailyFacts } from "../analysis/insights";
import { competitorOverview } from "../competitors/service";
import { pricePositions, priceHistorySeries, recommendPrice } from "../pricing/analytics";
import { createReport, REPORT_TYPES, type ReportType } from "../reports/generate";
import { enqueue } from "../jobs/queue";
import { createTask, TASK_CATEGORIES } from "../tasks";
import { addMemory } from "./memory";
import { eventLabel } from "../reports/generate";

type Ctx = { storeId: string; userId: string };
type ToolDef = { name: string; description: string; input_schema: Anthropic.Tool.InputSchema; schema: z.ZodType; run: (input: never, ctx: Ctx) => Promise<unknown>; summary?: (input: never) => string };

const S = {
  obj: (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object" as const, properties, required, additionalProperties: false }),
  str: (description: string) => ({ type: "string", description }),
  int: (description: string) => ({ type: "integer", description }),
  enum: (values: string[], description: string) => ({ type: "string", enum: values, description }),
};

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

async function storeOverview({ storeId }: Ctx) {
  const store = await db().query.stores.findFirst({ where: eq(stores.id, storeId) });
  const integ = await db().query.storeIntegrations.findFirst({ where: eq(storeIntegrations.storeId, storeId) });
  const counts = await db()
    .select({ status: storeProducts.status, n: sql<number>`count(*)::int`, inStock: sql<number>`count(*) filter (where ${storeProducts.inStock})::int` })
    .from(storeProducts)
    .where(eq(storeProducts.storeId, storeId))
    .groupBy(storeProducts.status);
  const cats = await db().execute(sql`select split_part(primary_category_name, ' > ', 1) as cat, count(*)::int as n from store_products where store_id = ${storeId} and status = 'active' group by 1 order by 2 desc limit 12`);
  const brands = await db().execute(sql`select brand_name as brand, count(*)::int as n from store_products where store_id = ${storeId} and status = 'active' and brand_name is not null group by 1 order by 2 desc limit 12`);
  const score = await computeScore(storeId);
  const facts = await dailyFacts(storeId);
  return {
    store: { name: store?.name, domain: store?.domain, platform: store?.platform, connection: store?.status, lastSync: iso(integ?.lastSyncAt), settings: store?.settings },
    products: Object.fromEntries(counts.map((c) => [c.status, { count: c.n, inStock: c.inStock }])),
    topCategories: cats.rows,
    topBrands: brands.rows,
    competitiveScore: { overall: score.overall, coverage: score.coverage, components: score.components.map((c) => ({ label: c.label, score: c.score, explanation: c.explanation, drivers: c.drivers })) },
    today: facts,
    dataAsOf: new Date().toISOString(),
  };
}

export const TOOLS: ToolDef[] = [
  {
    name: "get_store_overview",
    description: "Mağazanın genel durumu: ürün sayıları, kategoriler, markalar, bağlantı, rekabet puanı ve bileşenleri, son 24 saatin özeti, açık fırsat/tehdit sayıları. Genel durum sorularında önce bunu çağır.",
    input_schema: S.obj({}),
    schema: z.object({}),
    run: (_i, ctx) => storeOverview(ctx),
  },
  {
    name: "get_store_products",
    description: "Mağaza ürünlerini arar/listeler (ad, stok kodu, marka, kategori, fiyat, maliyet, stok, durum). En çok 50 sonuç.",
    input_schema: S.obj({
      query: S.str("Ad, stok kodu ya da barkodda aranacak metin (isteğe bağlı)"),
      brand: S.str("Marka filtresi (isteğe bağlı)"),
      category: S.str("Kategori adında geçen metin (isteğe bağlı)"),
      in_stock: { type: "boolean", description: "Yalnızca stokta olanlar / olmayanlar (isteğe bağlı)" },
      limit: S.int("En çok kaç ürün (1-50)"),
    }),
    schema: z.object({ query: z.string().optional(), brand: z.string().optional(), category: z.string().optional(), in_stock: z.boolean().optional(), limit: z.number().int().min(1).max(50).optional() }),
    run: async (i: { query?: string; brand?: string; category?: string; in_stock?: boolean; limit?: number }, { storeId }) => {
      const w = [eq(storeProducts.storeId, storeId), ne(storeProducts.status, "deleted")];
      if (i.query) w.push(or(ilike(storeProducts.name, `%${i.query}%`), ilike(storeProducts.sku, `%${i.query}%`), eq(storeProducts.barcode, i.query))!);
      if (i.brand) w.push(ilike(storeProducts.brandName, `%${i.brand}%`));
      if (i.category) w.push(ilike(storeProducts.primaryCategoryName, `%${i.category}%`));
      if (i.in_stock !== undefined) w.push(eq(storeProducts.inStock, i.in_stock));
      const rows = await db()
        .select({ id: storeProducts.id, name: storeProducts.name, sku: storeProducts.sku, brand: storeProducts.brandName, category: storeProducts.primaryCategoryName, price: storeProducts.price, salePrice: storeProducts.salePrice, cost: storeProducts.buyingPrice, stock: storeProducts.stockAmount, inStock: storeProducts.inStock, status: storeProducts.status })
        .from(storeProducts)
        .where(and(...w))
        .limit(i.limit ?? 20);
      return { count: rows.length, products: rows.map((r) => ({ ...r, link: `/products/${r.id}` })), note: "cost=null: maliyet IdeaSoft'ta girilmemiş." };
    },
  },
  {
    name: "get_competitors",
    description: "Takip edilen rakipler: tür, durum, erişim notu, takip edilen/eşleşen ürün sayısı, son 7 gün hareket sayısı, aktif kampanya, son tarama zamanı.",
    input_schema: S.obj({}),
    schema: z.object({}),
    run: async (_i, { storeId }) => (await competitorOverview(storeId)).map((c) => ({ id: c.id, name: c.name, domain: c.domain, kind: c.kind, status: c.status, accessNote: c.accessNote, trackedProducts: c.trackedProducts, matchedProducts: c.matchedProducts, events7d: c.events7d, activeCampaigns: c.activeCampaigns, lastScanAt: iso(c.lastScanAt), group: c.groupLabel, link: `/competitors/${c.id}` })),
  },
  {
    name: "get_competitor_products",
    description: "Bir rakibin takip edilen ürünleri (başlık, fiyat, liste fiyatı, stok, puan, son kontrol). competitor_id get_competitors'dan alınır.",
    input_schema: S.obj({ competitor_id: S.str("Rakip kimliği"), query: S.str("Başlıkta aranacak metin (isteğe bağlı)"), limit: S.int("En çok kaç ürün (1-50)") }, ["competitor_id"]),
    schema: z.object({ competitor_id: z.string().uuid(), query: z.string().optional(), limit: z.number().int().min(1).max(50).optional() }),
    run: async (i: { competitor_id: string; query?: string; limit?: number }, { storeId }) => {
      const w = [eq(competitorProducts.storeId, storeId), eq(competitorProducts.competitorId, i.competitor_id)];
      if (i.query) w.push(ilike(competitorProducts.title, `%${i.query}%`));
      const rows = await db().select().from(competitorProducts).where(and(...w)).orderBy(desc(competitorProducts.lastCheckedAt)).limit(i.limit ?? 25);
      return rows.map((r) => ({ id: r.id, title: r.title, brand: r.brand, price: r.price, listPrice: r.listPrice, inStock: r.inStock, rating: r.rating, reviewCount: r.reviewCount, status: r.status, lastCheckedAt: iso(r.lastCheckedAt), url: r.url }));
    },
  },
  {
    name: "compare_product_prices",
    description: "Eşleşen ürünlerde fiyat karşılaştırması: kendi fiyat, en düşük/en yüksek/ortalama/medyan rakip fiyatı, fark %, konum (cheapest/competitive/expensive), marj. 'Hangi ürünlerde pahalıyım' gibi sorular için position=expensive kullan.",
    input_schema: S.obj({ position: S.enum(["cheapest", "competitive", "expensive"], "Konum filtresi (isteğe bağlı)"), query: S.str("Ürün adında arama (isteğe bağlı)"), limit: S.int("En çok kaç ürün (1-50)") }),
    schema: z.object({ position: z.enum(["cheapest", "competitive", "expensive"]).optional(), query: z.string().optional(), limit: z.number().int().min(1).max(50).optional() }),
    run: async (i: { position?: string; query?: string; limit?: number }, { storeId }) => {
      const r = await pricePositions(storeId, { position: i.position, q: i.query, limit: i.limit ?? 20 });
      return {
        summary: r.summary,
        total: r.total,
        items: r.items.map((x) => ({ productId: x.productId, link: `/products/${x.productId}`, name: x.name, ownPrice: x.ownPrice, cost: x.cost, marginPct: x.marginPct, min: x.minPrice, median: x.medianPrice, max: x.maxPrice, diffPct: x.diffPct, position: x.position, cheapestCompetitor: x.cheapestCompetitor, competitors: x.competitorCount, matchesConfirmed: x.allConfirmed, lastUpdate: iso(x.lastUpdate) })),
        note: "Yalnızca onaylı ya da güveni ≥80 olan eşleşmeler; stokta olmayan rakip teklifleri hesaba katılmaz.",
      };
    },
  },
  {
    name: "get_price_history",
    description: "Bir mağaza ürününün ve eşleşen rakip ürünlerin fiyat geçmişi.",
    input_schema: S.obj({ product_id: S.str("Mağaza ürün kimliği"), range: S.enum(["24h", "7d", "30d", "90d", "365d"], "Zaman aralığı") }, ["product_id"]),
    schema: z.object({ product_id: z.string().uuid(), range: z.enum(["24h", "7d", "30d", "90d", "365d"]).optional() }),
    run: async (i: { product_id: string; range?: string }, { storeId }) => priceHistorySeries(storeId, i.product_id, i.range ?? "30d"),
  },
  {
    name: "get_price_recommendation",
    description: "Bir ürün için kâr marjı, mağaza stratejisi, rakip fiyatları ve oynaklığa göre kurala dayalı fiyat önerisi (gerekçe ve varsayımlarla).",
    input_schema: S.obj({ product_id: S.str("Mağaza ürün kimliği") }, ["product_id"]),
    schema: z.object({ product_id: z.string().uuid() }),
    run: async (i: { product_id: string }, { storeId }) => recommendPrice(storeId, i.product_id),
  },
  {
    name: "analyze_product_content",
    description: "Bir ürünün başlık, meta açıklama, açıklama uzunluğu ve görsel denetimi; eşleşen rakip ürünün içerik ölçüleriyle karşılaştırma.",
    input_schema: S.obj({ product_id: S.str("Mağaza ürün kimliği") }, ["product_id"]),
    schema: z.object({ product_id: z.string().uuid() }),
    run: async (i: { product_id: string }, { storeId }) => {
      const p = await db().query.storeProducts.findFirst({ where: and(eq(storeProducts.storeId, storeId), eq(storeProducts.id, i.product_id)) });
      if (!p) return { error: "Ürün bulunamadı." };
      const audit = auditProductContent(p);
      const cmp = (await contentComparison(storeId)).items.filter((x) => x.productId === p.id);
      return { product: { name: p.name, pageTitle: p.pageTitle, metaDescription: p.metaDescription, descriptionExcerpt: (p.descriptionHtml ?? "").replace(/<[^>]+>/g, " ").slice(0, 1200) }, audit, competitorComparison: cmp };
    },
  },
  {
    name: "analyze_competitor",
    description: "Tek bir rakibin derin analizi: ürünleri, fiyat konumu (bizimle ortak ürünlerde), son hareketleri, kampanyaları.",
    input_schema: S.obj({ competitor_id: S.str("Rakip kimliği"), days: S.int("Kaç günlük hareket (1-90)") }, ["competitor_id"]),
    schema: z.object({ competitor_id: z.string().uuid(), days: z.number().int().min(1).max(90).optional() }),
    run: async (i: { competitor_id: string; days?: number }, { storeId }) => {
      const c = await db().query.competitors.findFirst({ where: and(eq(competitors.storeId, storeId), eq(competitors.id, i.competitor_id)) });
      if (!c) return { error: "Rakip bulunamadı." };
      const since = new Date(Date.now() - (i.days ?? 30) * 86400_000);
      const ev = await db()
        .select({ type: marketEvents.type, n: sql<number>`count(*)::int`, avgDelta: sql<number>`round(avg(${marketEvents.deltaPct})::numeric, 1)` })
        .from(marketEvents)
        .where(and(eq(marketEvents.competitorId, c.id), gte(marketEvents.occurredAt, since)))
        .groupBy(marketEvents.type);
      const camps = await db().select().from(campaigns).where(and(eq(campaigns.competitorId, c.id), eq(campaigns.active, true))).limit(20);
      const pp = await pricePositions(storeId, { limit: 100000 });
      const shared = pp.items.filter((x) => x.offers.some((o) => o.competitorId === c.id));
      const cheaper = shared.filter((x) => x.ownPrice !== null && x.offers.some((o) => o.competitorId === c.id && o.price < x.ownPrice!));
      return {
        competitor: { name: c.name, domain: c.domain, kind: c.kind, status: c.status, accessNote: c.accessNote, profile: c.siteProfile, lastScanAt: iso(c.lastScanAt) },
        eventsByType: ev.map((e) => ({ type: eventLabel(e.type), count: e.n, avgChangePct: e.avgDelta })),
        activeCampaigns: camps.map((x) => ({ type: x.type, title: x.title, since: iso(x.startedAt) })),
        sharedProducts: shared.length,
        competitorCheaperOn: cheaper.length,
        examples: cheaper.slice(0, 10).map((x) => ({ name: x.name, ownPrice: x.ownPrice, theirPrice: x.offers.find((o) => o.competitorId === c.id)?.price, link: `/products/${x.productId}` })),
      };
    },
  },
  {
    name: "find_product_opportunities",
    description: "Rakiplerde olup mağazada olmayan ürünler (marka uyumuna göre sıralı) ve açık ürün/fiyat fırsatları.",
    input_schema: S.obj({ limit: S.int("En çok kaç ürün (1-50)") }),
    schema: z.object({ limit: z.number().int().min(1).max(50).optional() }),
    run: async (i: { limit?: number }, { storeId }) => {
      const m = await missingProducts(storeId, i.limit ?? 20);
      const opp = await db().select().from(insights).where(and(eq(insights.storeId, storeId), eq(insights.status, "open"), eq(insights.kind, "opportunity"))).orderBy(insights.priority).limit(20);
      return { missing: m, openOpportunities: opp.map((o) => ({ title: o.title, description: o.description, priority: o.priority, confidence: o.confidence, category: o.category })) };
    },
  },
  {
    name: "get_opportunities_threats",
    description: "Açık fırsat ve tehditler (öncelik, güven, etki, öneri).",
    input_schema: S.obj({ kind: S.enum(["opportunity", "threat"], "Yalnızca bir tür (isteğe bağlı)") }),
    schema: z.object({ kind: z.enum(["opportunity", "threat"]).optional() }),
    run: async (i: { kind?: string }, { storeId }) => {
      const rows = await db()
        .select()
        .from(insights)
        .where(and(eq(insights.storeId, storeId), eq(insights.status, "open"), ...(i.kind ? [eq(insights.kind, i.kind)] : [])))
        .orderBy(insights.priority, desc(insights.updatedAt))
        .limit(40);
      return rows.map((r) => ({ id: r.id, kind: r.kind, category: r.category, priority: r.priority, confidence: r.confidence, title: r.title, description: r.description, impact: r.impact, recommendation: r.recommendation, updatedAt: iso(r.updatedAt) }));
    },
  },
  {
    name: "get_recent_market_changes",
    description: "Son N gündeki rakip hareketleri (fiyat düşüşü/artışı, yeni ürün, stok, kampanya, yorum, SEO). 'Rakiplerim bugün ne yaptı' için days=1.",
    input_schema: S.obj({ days: S.int("Kaç gün (1-90)"), type: S.str("Hareket türü filtresi (isteğe bağlı): price_drop, price_increase, new_product, product_removed, stock_out, stock_in, campaign_start, campaign_end, new_review, seo_change") }),
    schema: z.object({ days: z.number().int().min(1).max(90).optional(), type: z.string().optional() }),
    run: async (i: { days?: number; type?: string }, { storeId }) => {
      const since = new Date(Date.now() - (i.days ?? 1) * 86400_000);
      const rows = await db()
        .select({ e: marketEvents, c: competitors.name, t: competitorProducts.title })
        .from(marketEvents)
        .leftJoin(competitors, eq(competitors.id, marketEvents.competitorId))
        .leftJoin(competitorProducts, eq(competitorProducts.id, marketEvents.competitorProductId))
        .where(and(eq(marketEvents.storeId, storeId), gte(marketEvents.occurredAt, since), ...(i.type ? [eq(marketEvents.type, i.type)] : [])))
        .orderBy(desc(marketEvents.occurredAt))
        .limit(60);
      return { since: since.toISOString(), count: rows.length, events: rows.map((r) => ({ when: iso(r.e.occurredAt), competitor: r.c, type: eventLabel(r.e.type), product: r.t, from: r.e.oldValue, to: r.e.newValue, changePct: r.e.deltaPct })) };
    },
  },
  {
    name: "get_reviews_summary",
    description: "Mağaza ve rakip yorumlarının özeti: puan, olumlu/olumsuz dağılım, en sık şikâyet konuları.",
    input_schema: S.obj({}),
    schema: z.object({}),
    run: async (_i, { storeId }) => reviewSummary(storeId),
  },
  {
    name: "generate_competitive_report",
    description: "Raporlar bölümünde PDF/Excel olarak indirilebilecek bir rapor oluşturur (arka planda hazırlanır).",
    input_schema: S.obj({ type: S.enum(Object.keys(REPORT_TYPES), "Rapor türü") }, ["type"]),
    schema: z.object({ type: z.enum(Object.keys(REPORT_TYPES) as [ReportType, ...ReportType[]]) }),
    run: async (i: { type: ReportType }, { storeId, userId }) => {
      const r = await createReport(storeId, i.type, userId);
      await enqueue("report.generate", { storeId, payload: { reportId: r.id }, priority: 3 });
      return { reportId: r.id, title: r.title, status: "hazırlanıyor", link: `/reports?id=${r.id}` };
    },
  },
  {
    name: "create_action_task",
    description: "Aksiyon Merkezi'ne ONAY BEKLEYEN bir görev önerisi ekler. Hiçbir değişikliği uygulamaz; kullanıcı kabul eder ya da reddeder. Somut, ölçülebilir öneriler için kullan.",
    input_schema: S.obj(
      {
        title: S.str("Görev başlığı"),
        description: S.str("Ne yapılacağı ve gerekçesi"),
        category: S.enum([...TASK_CATEGORIES], "Kategori"),
        priority: S.int("1 kritik, 2 yüksek, 3 orta, 4 düşük"),
        expected_impact: S.str("Beklenen etki"),
        period: S.enum(["daily", "weekly"], "Günlük ya da haftalık görev"),
      },
      ["title", "description", "category", "priority"],
    ),
    schema: z.object({ title: z.string().min(3).max(200), description: z.string().max(4000), category: z.enum(TASK_CATEGORIES), priority: z.number().int().min(1).max(4), expected_impact: z.string().max(500).optional(), period: z.enum(["daily", "weekly"]).optional() }),
    run: async (i: { title: string; description: string; category: (typeof TASK_CATEGORIES)[number]; priority: number; expected_impact?: string; period?: "daily" | "weekly" }, { storeId, userId }) => {
      const t = await createTask(storeId, { title: i.title, description: i.description, category: i.category, priority: i.priority, expectedImpact: i.expected_impact, period: i.period ?? "weekly" }, { source: "ai", userId });
      return { taskId: t.id, status: "onay bekliyor", link: "/actions" };
    },
    summary: (i: { title: string }) => `Görev önerisi: ${i.title}`,
  },
  {
    name: "save_memory",
    description: "Kullanıcının kalıcı bir tercihini, hedefini ya da mağaza bilgisini mağaza hafızasına kaydeder (ör. 'kârlılık en düşük fiyattan önemli'). Yalnızca kullanıcı açıkça kalıcı bir tercih/hedef belirttiğinde kullan.",
    input_schema: S.obj({ kind: S.enum(["preference", "goal", "fact", "competitor_note"], "Tür"), content: S.str("Kaydedilecek bilgi, tek cümle") }, ["kind", "content"]),
    schema: z.object({ kind: z.enum(["preference", "goal", "fact", "competitor_note"]), content: z.string().min(3).max(500) }),
    run: async (i: { kind: "preference" | "goal" | "fact" | "competitor_note"; content: string }, { storeId }) => {
      const m = await addMemory(storeId, i.kind, i.content, "user", 4);
      return { saved: true, id: m.id };
    },
    summary: (i: { content: string }) => `Hafızaya kaydedildi: ${i.content}`,
  },
];

export const TOOL_LABELS: Record<string, string> = {
  get_store_overview: "Mağaza durumu inceleniyor",
  get_store_products: "Ürünler sorgulanıyor",
  get_competitors: "Rakipler listeleniyor",
  get_competitor_products: "Rakip ürünleri okunuyor",
  compare_product_prices: "Fiyatlar karşılaştırılıyor",
  get_price_history: "Fiyat geçmişi okunuyor",
  get_price_recommendation: "Fiyat önerisi hesaplanıyor",
  analyze_product_content: "Ürün içeriği analiz ediliyor",
  analyze_competitor: "Rakip analiz ediliyor",
  find_product_opportunities: "Ürün fırsatları aranıyor",
  get_opportunities_threats: "Fırsat ve tehditler okunuyor",
  get_recent_market_changes: "Son piyasa hareketleri okunuyor",
  get_reviews_summary: "Yorumlar özetleniyor",
  generate_competitive_report: "Rapor oluşturuluyor",
  create_action_task: "Görev önerisi ekleniyor",
  save_memory: "Hafızaya kaydediliyor",
};

export function toolDefinitions(): Anthropic.Tool[] {
  return TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
}

const MAX_RESULT = 60_000;

export async function executeTool(name: string, input: unknown, ctx: Ctx): Promise<{ content: string; isError: boolean; summary: string }> {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) return { content: JSON.stringify({ error: `Bilinmeyen araç: ${name}` }), isError: true, summary: name };
  const parsed = t.schema.safeParse(input ?? {});
  if (!parsed.success) return { content: JSON.stringify({ error: "Geçersiz parametre", details: parsed.error.issues.slice(0, 5) }), isError: true, summary: TOOL_LABELS[name] ?? name };
  try {
    const out = await t.run(parsed.data as never, ctx);
    let text = JSON.stringify(out);
    if (text.length > MAX_RESULT) {
      // Büyük sonuç kesilmez; modele özet ve uyarı verilir ki daha dar bir sorgu yapsın.
      text = JSON.stringify({ warning: "Sonuç çok büyük; daha dar filtrelerle (limit, query) tekrar sorgula.", sizeChars: text.length, preview: text.slice(0, 8000) });
    }
    return { content: text, isError: false, summary: t.summary ? t.summary(parsed.data as never) : (TOOL_LABELS[name] ?? name) };
  } catch (e) {
    return { content: JSON.stringify({ error: (e as Error).message.slice(0, 300) }), isError: true, summary: TOOL_LABELS[name] ?? name };
  }
}

export async function storeProductsByIds(storeId: string, ids: string[]) {
  return ids.length ? db().select({ id: storeProducts.id, name: storeProducts.name }).from(storeProducts).where(and(eq(storeProducts.storeId, storeId), inArray(storeProducts.id, ids))) : [];
}
