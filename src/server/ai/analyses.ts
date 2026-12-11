/**
 * Arka planda çalışan AI analizleri. Hepsi yapılandırılmış çıktı (JSON şeması) kullanır ve mağazanın gerçek
 * verisinden hazırlanan "olgular" üzerine kuruludur; model olgu dışı sayı üretmemeye yönlendirilir.
 * AI yapılandırılmamışsa çağıran taraf kurala dayalı sonuca düşer (sonuçta `source: "rules"` yazar).
 */
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { analysisResults, competitorProducts, competitors, productMatches, reviews, storeProducts, stores } from "../db/schema";
import { dailyFacts } from "../analysis/insights";
import { auditProductContent, TOPIC_LABELS } from "../analysis/content";
import { assertPublicUrl, getRobots } from "../competitors/fetcher";
import { normalizeDomain, stripHtml } from "../lib/text";
import { log } from "../lib/logger";
import { aiClient, aiModel, baseParams, textOf } from "./client";
import { memoryContext } from "./memory";
import type { ReportPayload } from "../reports/generate";

async function structured<T extends z.ZodType>(schema: T, system: string, user: string, maxTokens = 8000): Promise<z.infer<T>> {
  const r = await aiClient().beta.messages.parse({
    ...baseParams(),
    max_tokens: maxTokens,
    output_config: { ...baseParams().output_config, format: betaZodOutputFormat(schema) },
    system,
    messages: [{ role: "user", content: user }],
  });
  if (r.stop_reason === "refusal") throw new Error("AI isteği reddetti.");
  if (!r.parsed_output) throw new Error("AI yapılandırılmış çıktı üretemedi.");
  return r.parsed_output as z.infer<T>;
}

const ANALYST = "Sen PriceWatch'ın rekabet analistisin. Türkçe yaz. Yalnızca verilen olgulara dayan; olgularda olmayan sayı, ürün ya da rakip uydurma. Kısa, somut ve uygulanabilir ol.";

// ───────────────────────────── günlük özet

const DailySchema = z.object({
  summary: z.string().describe("3-5 cümlelik günlük özet; sayılar yalnızca olgulardan"),
  priorities: z.array(z.string()).describe("Bugün yapılması önerilen en fazla 3 somut iş"),
  confidence: z.enum(["yüksek", "orta", "düşük"]),
});

export async function aiDailySummary(storeId: string) {
  const facts = await dailyFacts(storeId);
  const memory = await memoryContext(storeId);
  const out = await structured(DailySchema, ANALYST, `Mağaza hafızası:\n${memory}\n\nBugünün olguları (JSON):\n${JSON.stringify(facts)}\n\nMağaza sahibine bugünün rekabet özetini yaz. Kârlılık tercihlerini dikkate al.`, 4000);
  return { ...out, facts, model: aiModel() };
}

// ───────────────────────────── rakip keşfi

const DiscoverySchema = z.object({
  suggestions: z.array(
    z.object({
      name: z.string(),
      website: z.string().describe("https:// ile başlayan ana sayfa adresi"),
      type: z.enum(["store", "marketplace_seller", "brand_store", "marketplace"]),
      reason: z.string().describe("Neden rakip olduğu: aynı ürünler, aynı markalar, aynı kategori gibi somut gerekçe"),
      matchType: z.enum(["same_products", "same_brands", "same_category", "marketplace"]),
    }),
  ),
});

export async function aiDiscoverCompetitors(storeId: string) {
  const store = await db().query.stores.findFirst({ where: eq(stores.id, storeId) });
  const cats = await db().execute(sql`select split_part(primary_category_name, ' > ', 1) as c, count(*)::int n from store_products where store_id = ${storeId} and status='active' group by 1 order by 2 desc limit 10`);
  const brands = await db().execute(sql`select brand_name b, count(*)::int n from store_products where store_id = ${storeId} and status='active' and brand_name is not null group by 1 order by 2 desc limit 15`);
  const samples = await db().select({ name: storeProducts.name }).from(storeProducts).where(and(eq(storeProducts.storeId, storeId), eq(storeProducts.status, "active"))).limit(25);
  const existing = await db().select({ domain: competitors.domain }).from(competitors).where(eq(competitors.storeId, storeId));
  const brief = `Mağaza: ${store?.name} (${store?.domain}), Türkiye.\nKategoriler: ${JSON.stringify(cats.rows)}\nMarkalar: ${JSON.stringify(brands.rows)}\nÖrnek ürünler: ${samples.map((s) => s.name).join("; ")}\nZaten takip edilenler: ${existing.map((e) => e.domain).join(", ") || "yok"}`;
  let research = "";
  let usedWebSearch = false;
  try {
    const r = await aiClient().beta.messages.create({
      ...baseParams(),
      max_tokens: 12000,
      system: `${ANALYST} Web aramasıyla Türkiye'de bu mağazayla aynı ürünleri/markaları satan çevrimiçi mağazaları bul. Her biri için ana sayfa adresini ve gerekçeyi yaz. Emin olmadığın siteyi önerme.`,
      tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 6 }],
      messages: [{ role: "user", content: brief }],
    });
    research = textOf(r.content);
    usedWebSearch = r.content.some((b) => b.type === "server_tool_use" || b.type === "web_search_tool_result");
  } catch (e) {
    await log("warn", "ai", "Web aramalı rakip keşfi yapılamadı; model bilgisine dayanılacak", { error: (e as Error).message }, storeId);
  }
  const out = await structured(
    DiscoverySchema,
    ANALYST,
    `${brief}\n\n${research ? `Araştırma notları:\n${research}` : "Web araması yapılamadı; yalnızca iyi bildiğin, gerçekten var olan Türk e-ticaret sitelerini öner."}\n\nEn fazla 8 rakip öner. Zaten takip edilenleri tekrar önerme.`,
  );
  // Önerilen adresler doğrulanır: geçerli ve herkese açık mı, robots.txt'ye erişilebiliyor mu.
  const verified = [];
  for (const s of out.suggestions.slice(0, 8)) {
    let status: "reachable" | "unreachable" | "invalid" = "invalid";
    let note = "";
    try {
      const u = await assertPublicUrl(s.website.startsWith("http") ? s.website : `https://${s.website}`);
      if (existing.some((e) => e.domain === normalizeDomain(u.host))) continue;
      const rb = await getRobots(u.origin);
      status = rb.status > 0 && rb.status < 500 ? "reachable" : "unreachable";
      note = rb.status === 0 ? "Siteye bu sunucudan ulaşılamadı." : "";
    } catch (e) {
      note = (e as Error).message;
    }
    verified.push({ ...s, verification: status, verificationNote: note });
  }
  const payload = { suggestions: verified, usedWebSearch, basis: usedWebSearch ? "web_search" : "model_knowledge" };
  await db().insert(analysisResults).values({ storeId, type: "competitor_discovery", payload, source: "ai", model: aiModel(), dataAsOf: new Date() });
  return payload;
}

// ───────────────────────────── ürün içeriği

const ContentSchema = z.object({
  seoTitle: z.string().describe("40-65 karakter SEO başlığı"),
  metaDescription: z.string().describe("120-160 karakter meta açıklama"),
  descriptionHtml: z.string().describe("Özgün ürün açıklaması; yalnızca <h3>, <p>, <ul>, <li>, <strong> etiketleri"),
  keywords: z.array(z.string()),
  improvements: z.array(z.string()).describe("Rakiplere göre içerikte yapılan iyileştirmeler"),
  missingInfo: z.array(z.string()).describe("Ürün verisinde olmadığı için yazılamayan ve mağaza sahibinin eklemesi gereken bilgiler"),
});

export async function aiProductContent(storeId: string, productId: string) {
  const p = await db().query.storeProducts.findFirst({ where: and(eq(storeProducts.storeId, storeId), eq(storeProducts.id, productId)) });
  if (!p) throw new Error("Ürün bulunamadı.");
  const comps = await db()
    .select({ title: competitorProducts.title, metaTitle: competitorProducts.metaTitle, metaDescription: competitorProducts.metaDescription, description: competitorProducts.description, imageCount: competitorProducts.imageCount })
    .from(productMatches)
    .innerJoin(competitorProducts, eq(competitorProducts.id, productMatches.competitorProductId))
    .where(and(eq(productMatches.storeProductId, p.id), sql`${productMatches.status} <> 'rejected'`))
    .limit(3);
  const audit = auditProductContent(p);
  const out = await structured(
    ContentSchema,
    `${ANALYST} Ürün içeriği yazarken rakip metinlerini KOPYALAMA ve yeniden ifade etme; yalnızca hangi bilgileri sunduklarından öğren. Ürün verisinde olmayan teknik değer, ölçü, garanti ya da sertifika uydurma; bunları missingInfo'ya yaz.`,
    `Ürün: ${JSON.stringify({ name: p.name, brand: p.brandName, category: p.primaryCategoryName, sku: p.sku, pageTitle: p.pageTitle, metaDescription: p.metaDescription, description: stripHtml(p.descriptionHtml).slice(0, 4000), images: p.images.length })}\nİçerik denetimi: ${JSON.stringify(audit.issues)}\nRakip içerik ölçüleri (yalnızca hangi bilgileri verdiklerine bak): ${JSON.stringify(comps.map((c) => ({ title: c.title, metaTitle: c.metaTitle, descriptionTopics: stripHtml(c.description).slice(0, 1500), imageCount: c.imageCount })))}`,
  );
  await db().insert(analysisResults).values({ storeId, type: "content_analysis", subjectRef: p.id, payload: { ...out, audit }, source: "ai", model: aiModel(), dataAsOf: new Date() });
  return { ...out, audit };
}

// ───────────────────────────── yorum analizi

const ReviewSchema = z.object({
  items: z.array(z.object({ id: z.string(), sentiment: z.enum(["positive", "neutral", "negative"]), topics: z.array(z.enum(Object.keys(TOPIC_LABELS) as [string, ...string[]])) })),
});

export async function aiClassifyReviews(storeId: string, limit = 60) {
  const pending = await db().select().from(reviews).where(and(eq(reviews.storeId, storeId), isNull(reviews.analysisSource))).limit(limit);
  const rulesOnly = await db().select().from(reviews).where(and(eq(reviews.storeId, storeId), eq(reviews.analysisSource, "rules"))).limit(Math.max(0, limit - pending.length));
  const batch = [...pending, ...rulesOnly].filter((r) => r.content || r.title);
  if (!batch.length) return 0;
  const out = await structured(
    ReviewSchema,
    `${ANALYST} Müşteri yorumlarını duygu ve konu olarak sınıflandır. Konular: ${JSON.stringify(TOPIC_LABELS)}.`,
    JSON.stringify(batch.map((r) => ({ id: r.id, rating: r.rating, title: r.title, text: (r.content ?? "").slice(0, 800) }))),
  );
  const ids = new Set(batch.map((b) => b.id));
  for (const it of out.items) {
    if (!ids.has(it.id)) continue;
    await db().update(reviews).set({ sentiment: it.sentiment, topics: it.topics, analysisSource: "ai" }).where(eq(reviews.id, it.id));
  }
  return out.items.length;
}

// ───────────────────────────── eşleşme doğrulama (güven 60-79)

const VerifySchema = z.object({ items: z.array(z.object({ matchId: z.string(), sameProduct: z.boolean(), confidence: z.number().int().min(0).max(100), reason: z.string() })) });

export async function aiVerifyMatches(storeId: string, limit = 30) {
  const rows = await db()
    .select({ m: productMatches, sp: storeProducts, cp: competitorProducts })
    .from(productMatches)
    .innerJoin(storeProducts, eq(storeProducts.id, productMatches.storeProductId))
    .innerJoin(competitorProducts, eq(competitorProducts.id, productMatches.competitorProductId))
    .where(and(eq(productMatches.storeId, storeId), eq(productMatches.status, "suggested"), sql`${productMatches.confidence} between 60 and 79`, sql`${productMatches.method} <> 'ai'`))
    .limit(limit);
  if (!rows.length) return 0;
  const out = await structured(
    VerifySchema,
    `${ANALYST} İki ürün kaydının aynı ürün (aynı model, aynı varyant/ölçü) olup olmadığına karar ver. Farklı güç, voltaj, ölçü, renk ya da set içeriği farklı ürün demektir.`,
    JSON.stringify(rows.map((r) => ({ matchId: r.m.id, ours: { name: r.sp.name, brand: r.sp.brandName, sku: r.sp.sku, barcode: r.sp.barcode, price: r.sp.salePrice }, theirs: { title: r.cp.title, brand: r.cp.brand, sku: r.cp.sku, mpn: r.cp.mpn, gtin: r.cp.gtin, price: r.cp.price } }))),
  );
  for (const it of out.items) {
    const row = rows.find((r) => r.m.id === it.matchId);
    if (!row) continue;
    const conf = it.sameProduct ? Math.max(row.m.confidence, Math.min(94, it.confidence)) : Math.min(row.m.confidence, 40);
    await db()
      .update(productMatches)
      .set({ confidence: conf, method: "ai", reasons: [...row.m.reasons, `AI: ${it.reason}`] })
      .where(eq(productMatches.id, it.matchId));
  }
  return out.items.length;
}

// ───────────────────────────── strateji raporu anlatısı

const StrategySchema = z.object({
  executiveSummary: z.string(),
  pricingStrategy: z.string(),
  productStrategy: z.string(),
  marketingStrategy: z.string(),
  weeklyPlan: z.array(z.string()),
  risks: z.array(z.string()),
});

export async function aiStrategyNarrative(storeId: string, payload: ReportPayload): Promise<ReportPayload> {
  const memory = await memoryContext(storeId);
  const out = await structured(StrategySchema, ANALYST, `Mağaza hafızası:\n${memory}\n\nRapor verileri (JSON):\n${JSON.stringify(payload.sections).slice(0, 60_000)}\n\nBu verilere dayanarak mağaza için strateji raporu yaz.`, 12000);
  return {
    ...payload,
    sections: [
      { kind: "text", title: "Yönetici özeti (AI)", text: out.executiveSummary },
      { kind: "text", title: "Fiyat stratejisi", text: out.pricingStrategy },
      { kind: "text", title: "Ürün stratejisi", text: out.productStrategy },
      { kind: "text", title: "Pazarlama ve kampanya", text: out.marketingStrategy },
      { kind: "text", title: "Bu haftanın planı", text: out.weeklyPlan.map((x, i) => `${i + 1}. ${x}`).join("\n") },
      { kind: "text", title: "Riskler", text: out.risks.map((x) => `• ${x}`).join("\n") },
      ...payload.sections,
    ],
    dataNote: `${payload.dataNote} AI bölümleri ${aiModel()} ile, yukarıdaki verilere dayanılarak oluşturuldu.`,
  };
}

export async function storesWithCompetitors() {
  const r = await db().selectDistinct({ storeId: competitors.storeId }).from(competitors);
  return r.map((x) => x.storeId);
}

export async function productsForIds(storeId: string, ids: string[]) {
  return ids.length ? db().select().from(storeProducts).where(and(eq(storeProducts.storeId, storeId), inArray(storeProducts.id, ids))) : [];
}
