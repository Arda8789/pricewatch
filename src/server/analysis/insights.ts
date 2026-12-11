/**
 * Fırsatlar ve tehditler merkezi. Bütün analizlerden kurallarla fırsat / tehdit üretir; her kayıt:
 * olay, ilgili rakip / ürün, mağazaya etkisi, öneri, güven ve öncelik (1 kritik … 4 düşük) içerir.
 * `fingerprint` aynı durumun tekrar tekrar eklenmesini önler; artık geçerli olmayan kayıt "resolved" olur.
 * Yeni ve öncelikli (1-2) kayıtlar bildirim üretir.
 */
import crypto from "node:crypto";
import { and, desc, eq, gte, inArray, ne, notInArray, sql } from "drizzle-orm";
import { db } from "../db";
import { analysisResults, campaigns, competitorProducts, competitors, insights, marketEvents, storeProducts } from "../db/schema";
import { notify } from "../notifications";
import { pricePositions, type PricePosition } from "../pricing/analytics";
import { round } from "../lib/stats";
import { missingProducts, reviewSummary, storeContentOverview } from "./content";
import { saveScoreSnapshot } from "./score";

type InsightInput = Omit<typeof insights.$inferInsert, "storeId" | "fingerprint" | "status"> & { key: string };
const fp = (k: string) => crypto.createHash("sha1").update(k).digest("hex");
const tl = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n.toLocaleString("tr-TR", { maximumFractionDigits: 2 })} TL`);

function priceInsights(items: PricePosition[]): InsightInput[] {
  const out: InsightInput[] = [];
  for (const i of items) {
    const unverified = i.allConfirmed ? "" : " (eşleşme henüz onaylanmadı)";
    if (i.position === "expensive" && (i.diffPct ?? 0) >= 5) {
      const gap = i.diffPct!;
      out.push({
        key: `price_expensive:${i.productId}`,
        kind: "threat",
        category: "price",
        title: `${i.name}: rakipten %${gap} pahalı`,
        description: `${i.cheapestCompetitor} bu ürünü ${tl(i.minPrice)}'ye satıyor; sizin fiyatınız ${tl(i.ownPrice)}${unverified}.`,
        impact: gap >= 15 ? "Bu fiyat farkında satış kaybı riski yüksek." : "Fiyata duyarlı müşteriler rakibe yönelebilir.",
        recommendation: i.marginPct !== null && i.marginPct < 15 ? "Marjınız düşük; fiyat yerine kargo, garanti ya da içerikle farklılaşmayı değerlendirin." : "Fiyat önerisini inceleyin; kârlılık sınırınız içinde rekabetçi bir fiyat belirleyin.",
        priority: gap >= 15 ? 1 : gap >= 8 ? 2 : 3,
        confidence: i.allConfirmed ? 90 : 70,
        refs: { storeProductId: i.productId },
        data: { gapPct: gap, minPrice: i.minPrice, ownPrice: i.ownPrice, competitor: i.cheapestCompetitor },
      });
    }
    if (i.position === "cheapest" && i.minPrice && i.ownPrice && i.minPrice > i.ownPrice * 1.05) {
      const room = round(((i.minPrice - i.ownPrice) / i.ownPrice) * 100, 1);
      out.push({
        key: `price_room:${i.productId}`,
        kind: "opportunity",
        category: "price",
        title: `${i.name}: %${room} fiyat artırma alanı`,
        description: `En düşük rakip fiyatı ${tl(i.minPrice)}; siz ${tl(i.ownPrice)}'ye satıyorsunuz${unverified}.`,
        impact: `Fiyatı rakibin hemen altına çekmek, en uygun satıcı konumunu koruyarak ürün başına yaklaşık ${tl(round(i.minPrice * 0.99 - i.ownPrice, 2))} ek kâr sağlayabilir.`,
        recommendation: "Fiyat önerisini inceleyin ve rakibin hemen altında kalacak bir fiyatı değerlendirin.",
        priority: room >= 15 ? 2 : 3,
        confidence: i.allConfirmed ? 85 : 65,
        refs: { storeProductId: i.productId },
        data: { roomPct: room, minPrice: i.minPrice, ownPrice: i.ownPrice },
      });
    }
    const outOfStockRivals = i.offers.filter((o) => o.inStock === false);
    if (outOfStockRivals.length && outOfStockRivals.length === i.offers.length) {
      out.push({
        key: `rival_stockout:${i.productId}`,
        kind: "opportunity",
        category: "stock",
        title: `${i.name}: takip edilen bütün rakiplerde stok yok`,
        description: `${outOfStockRivals.map((o) => o.competitorName).join(", ")} bu ürünü şu an satamıyor.`,
        impact: "Talep size yönelebilir; fiyat ve stok seviyenizi gözden geçirmenin tam zamanı.",
        recommendation: "Stok miktarınızı kontrol edin; fiyatı düşürmeden satışları takip edin, mümkünse fiyatı koruyun ya da hafifçe artırın.",
        priority: 2,
        confidence: 80,
        refs: { storeProductId: i.productId },
        data: { rivals: outOfStockRivals.map((o) => o.competitorName) },
      });
    }
  }
  return out;
}

export async function generateInsights(storeId: string) {
  const list: InsightInput[] = [];
  const pp = await pricePositions(storeId, { limit: 100000 });
  list.push(...priceInsights(pp.items));

  // Mağazada stok yok, rakipte var (eşleşmiş ürünler)
  const ownOos = pp.items.filter((i) => i.offers.some((o) => o.inStock !== false));
  if (ownOos.length) {
    const ids = ownOos.map((i) => i.productId);
    const oos = await db().select({ id: storeProducts.id, name: storeProducts.name }).from(storeProducts).where(and(inArray(storeProducts.id, ids), eq(storeProducts.inStock, false), eq(storeProducts.status, "active")));
    for (const p of oos) {
      list.push({
        key: `own_stockout:${p.id}`,
        kind: "threat",
        category: "stock",
        title: `${p.name}: sizde stok yok, rakipte var`,
        description: "Ürün mağazanızda tükenmiş; rakipler satmaya devam ediyor.",
        impact: "Bu üründeki talep doğrudan rakibe gidiyor.",
        recommendation: "Stok tedarikini hızlandırın ya da ürün sayfasında tahmini temin süresi gösterin.",
        priority: 2,
        confidence: 85,
        refs: { storeProductId: p.id },
        data: {},
      });
    }
  }

  // Yeni rakip kampanyaları (son 7 gün)
  const camps = await db()
    .select({ ca: campaigns, c: { name: competitors.name } })
    .from(campaigns)
    .innerJoin(competitors, eq(competitors.id, campaigns.competitorId))
    .where(and(eq(campaigns.storeId, storeId), eq(campaigns.active, true), gte(campaigns.startedAt, new Date(Date.now() - 7 * 86400_000))));
  const siteCamps = camps.filter((x) => !x.ca.competitorProductId);
  for (const x of siteCamps) {
    list.push({
      key: `campaign:${x.ca.id}`,
      kind: "threat",
      category: "campaign",
      title: `${x.c.name} yeni kampanya başlattı`,
      description: x.ca.title,
      impact: x.ca.type === "free_shipping" ? "Ücretsiz kargo, toplam sepet fiyatında rakibi öne çıkarabilir." : "Kampanya süresince fiyata duyarlı müşteriler rakibe yönelebilir.",
      recommendation: x.ca.type === "free_shipping" ? "Kargo eşiğinizi ve kargo ücretinizi rakiple karşılaştırın." : "Benzer bir kampanya yerine en çok çakışan ürünlerde hedefli bir teklif değerlendirin.",
      priority: 3,
      confidence: 70,
      refs: { competitorId: x.ca.competitorId },
      data: { type: x.ca.type },
    });
  }
  const productCampCount = camps.filter((x) => x.ca.competitorProductId).length;
  if (productCampCount >= 3) {
    list.push({
      key: `campaign_wave:${new Date().toISOString().slice(0, 10)}`,
      kind: "threat",
      category: "campaign",
      title: `Rakipler son 7 günde ${productCampCount} üründe indirim başlattı`,
      description: "Eşleşen ürünlerde üstü çizili fiyatla indirim yapılıyor.",
      impact: "İndirimler fiyat konumunuzu zayıflatabilir.",
      recommendation: "Fiyat ve Piyasa → Kampanyalar sekmesinden etkilenen ürünleri inceleyin.",
      priority: 3,
      confidence: 75,
      refs: {},
      data: { count: productCampCount },
    });
  }

  // Rakip fiyat artışı → fırsat (son 3 gün, eşleşmiş ürünler)
  const ups = await db()
    .select({ e: marketEvents, c: { name: competitors.name } })
    .from(marketEvents)
    .innerJoin(competitors, eq(competitors.id, marketEvents.competitorId))
    .where(and(eq(marketEvents.storeId, storeId), eq(marketEvents.type, "price_increase"), gte(marketEvents.occurredAt, new Date(Date.now() - 3 * 86400_000)), gte(marketEvents.deltaPct, 5)));
  for (const u of ups) {
    list.push({
      key: `rival_price_up:${u.e.id}`,
      kind: "opportunity",
      category: "price",
      title: `${u.c.name} fiyatını %${u.e.deltaPct} artırdı`,
      description: `${u.e.oldValue} → ${u.e.newValue} TL`,
      impact: "Fiyat avantajınız arttı; aynı üründe fiyat konumunuzu yeniden değerlendirebilirsiniz.",
      recommendation: "Ürünün fiyat önerisini inceleyin.",
      priority: 3,
      confidence: 80,
      refs: { competitorId: u.e.competitorId ?? undefined, competitorProductId: u.e.competitorProductId ?? undefined },
      data: {},
    });
  }

  // Eksik ürünler
  const missing = await missingProducts(storeId, 20);
  if (missing.highFit > 0) {
    list.push({
      key: "missing_products",
      kind: "opportunity",
      category: "product",
      title: `Rakiplerde olup sizde olmayan ${missing.total} ürün; ${missing.highFit} tanesi kataloğunuzla yüksek uyumlu`,
      description: missing.items
        .filter((i) => i.fit === "high")
        .slice(0, 5)
        .map((i) => `${i.title} (${i.competitor}${i.price ? ", " + tl(i.price) : ""})`)
        .join("; "),
      impact: "Halihazırda sattığınız markalardaki eksik ürünler, mevcut müşterilerinize ek satış fırsatıdır.",
      recommendation: "Ürün Analizi → Eksik Ürünler listesinden tedarik edilebilecekleri seçin.",
      priority: 3,
      confidence: 70,
      refs: {},
      data: { total: missing.total, highFit: missing.highFit },
    });
  }

  // İçerik / SEO
  const content = await storeContentOverview(storeId);
  const thin = (content.issueCounts.thin_desc ?? 0) + (content.issueCounts.no_images ?? 0) + (content.issueCounts.no_meta ?? 0);
  if (thin > 0) {
    list.push({
      key: "content_gaps",
      kind: "opportunity",
      category: "seo",
      title: `${thin} üründe kritik içerik eksiği`,
      description: [
        content.issueCounts.no_meta ? `${content.issueCounts.no_meta} ürünün meta açıklaması yok` : "",
        content.issueCounts.thin_desc ? `${content.issueCounts.thin_desc} ürünün açıklaması 50 kelimeden kısa` : "",
        content.issueCounts.no_images ? `${content.issueCounts.no_images} ürünün görseli yok` : "",
      ]
        .filter(Boolean)
        .join(", "),
      impact: "Eksik içerik arama motoru görünürlüğünü ve dönüşüm oranını düşürür.",
      recommendation: "Ürün Analizi → İçerik & SEO sekmesinden en düşük puanlı ürünlerle başlayın; AI ile özgün açıklama taslağı oluşturabilirsiniz.",
      priority: thin > 50 ? 2 : 3,
      confidence: 90,
      refs: {},
      data: { ...content.issueCounts },
    });
  }

  // Yorumlar: sık şikâyet
  const rv = await reviewSummary(storeId);
  const topC = rv.own.topComplaints[0];
  if (topC && topC.count >= 2) {
    list.push({
      key: `complaint:${topC.key}`,
      kind: "threat",
      category: "review",
      title: `Olumsuz yorumlarda en sık konu: ${topC.label}`,
      description: `${topC.count} olumsuz yorumda bu konu geçiyor (toplam ${rv.own.count} yorum, ortalama ${rv.own.avgRating ?? "—"}/5).`,
      impact: "Tekrarlayan şikâyet, ürün puanını ve dönüşümü düşürür.",
      recommendation: topC.key === "shipping" ? "Kargo firmanızı ve hazırlık sürenizi gözden geçirin; ürün sayfasında net teslim süresi yazın." : "İlgili ürünlerin açıklamalarını ve satış sonrası sürecinizi gözden geçirin.",
      priority: topC.count >= 5 ? 2 : 3,
      confidence: 75,
      refs: {},
      data: { topic: topC.key },
    });
  }

  // Rekabet puanı
  const score = await saveScoreSnapshot(storeId);
  if (score.delta !== null && score.delta <= -5) {
    list.push({
      key: `score_drop:${new Date().toISOString().slice(0, 10)}`,
      kind: "threat",
      category: "score",
      title: `Rekabet puanınız ${Math.abs(score.delta)} puan düştü`,
      description: score.changes.join("; ") || "Bileşenlerde düşüş var.",
      impact: "Rakiplere göre konumunuz zayıflıyor.",
      recommendation: "Genel Bakış → Rekabet puanı kartından düşen bileşenlerin nedenlerini inceleyin.",
      priority: 2,
      confidence: 80,
      refs: {},
      data: { delta: score.delta },
    });
    await notify(storeId, { type: "score_change", severity: "warning", title: `Rekabet puanı ${Math.abs(score.delta)} puan düştü`, body: score.changes.join("; "), link: "/overview", dedupeKey: `score:${new Date().toISOString().slice(0, 10)}` });
  }

  // Kaydet: yeni olanlar eklenir, var olanlar güncellenir, artık üretilmeyen açık kayıtlar çözüldü sayılır
  const now = new Date();
  const fps: string[] = [];
  let created = 0;
  for (const i of list) {
    const f = fp(i.key);
    fps.push(f);
    const { key: _k, ...rest } = i;
    const res = await db()
      .insert(insights)
      .values({ ...rest, storeId, fingerprint: f, status: "open", source: "rules" })
      .onConflictDoUpdate({
        target: [insights.storeId, insights.fingerprint],
        set: { title: rest.title, description: rest.description, impact: rest.impact, recommendation: rest.recommendation, priority: rest.priority, confidence: rest.confidence, data: rest.data, updatedAt: now, status: sql`case when ${insights.status} = 'resolved' then 'open' else ${insights.status} end` },
      })
      .returning({ id: insights.id, createdAt: insights.createdAt });
    if (res[0] && res[0].createdAt.getTime() >= now.getTime() - 1000) {
      created++;
      if (rest.priority <= 2) {
        await notify(storeId, {
          type: rest.kind === "threat" ? "threat" : "opportunity",
          severity: rest.priority === 1 ? "critical" : rest.kind === "threat" ? "warning" : "success",
          title: rest.title,
          body: rest.description,
          link: "/opportunities",
          dedupeKey: `insight:${f}`,
        });
      }
    }
  }
  const resolved = await db()
    .update(insights)
    .set({ status: "resolved", updatedAt: now })
    .where(and(eq(insights.storeId, storeId), eq(insights.status, "open"), eq(insights.source, "rules"), fps.length ? notInArray(insights.fingerprint, fps) : sql`true`))
    .returning({ id: insights.id });
  return { generated: list.length, created, resolved: resolved.length, score };
}

/** Bugünkü hareketlerin ve analizlerin yapılandırılmış özeti (AI ya da metin şablonu bunu anlatır). */
export async function dailyFacts(storeId: string) {
  const since = new Date(Date.now() - 24 * 3600_000);
  const ev = await db()
    .select({ type: marketEvents.type, n: sql<number>`count(*)::int` })
    .from(marketEvents)
    .where(and(eq(marketEvents.storeId, storeId), gte(marketEvents.occurredAt, since)))
    .groupBy(marketEvents.type);
  const byType = Object.fromEntries(ev.map((e) => [e.type, e.n]));
  const totalEvents = ev.reduce((s, e) => s + e.n, 0);
  const open = await db()
    .select({ kind: insights.kind, priority: insights.priority, title: insights.title, category: insights.category })
    .from(insights)
    .where(and(eq(insights.storeId, storeId), eq(insights.status, "open")))
    .orderBy(insights.priority, desc(insights.updatedAt));
  const pp = await pricePositions(storeId, { limit: 100000 });
  const advantage = pp.items.filter((i) => i.position === "cheapest").length;
  const risk = pp.items.filter((i) => i.position === "expensive" && (i.diffPct ?? 0) >= 5).length;
  const tracked = await db().select({ n: sql<number>`count(*)::int` }).from(competitorProducts).where(and(eq(competitorProducts.storeId, storeId), ne(competitorProducts.status, "removed")));
  return {
    asOf: new Date().toISOString(),
    eventsLast24h: totalEvents,
    eventsByType: byType,
    priceAdvantageProducts: advantage,
    priceRiskProducts: risk,
    comparedProducts: pp.summary.compared,
    trackedCompetitorProducts: tracked[0].n,
    openOpportunities: open.filter((o) => o.kind === "opportunity").length,
    openThreats: open.filter((o) => o.kind === "threat").length,
    criticalThreats: open.filter((o) => o.kind === "threat" && o.priority === 1).length,
    topItems: open.slice(0, 5).map((o) => ({ kind: o.kind, priority: o.priority, title: o.title })),
  };
}

export function ruleSummaryText(f: Awaited<ReturnType<typeof dailyFacts>>): string {
  if (!f.trackedCompetitorProducts) return "Henüz takip edilen rakip ürün yok. Rakip ekledikten ve ilk tarama tamamlandıktan sonra günlük özet burada görünecek.";
  const parts: string[] = [];
  parts.push(f.eventsLast24h ? `Son 24 saatte ${f.eventsLast24h} rakip hareketi tespit edildi.` : "Son 24 saatte rakip hareketi tespit edilmedi.");
  if (f.comparedProducts) parts.push(`Karşılaştırılan ${f.comparedProducts} üründen ${f.priceAdvantageProducts} tanesinde en uygun fiyat sizde; ${f.priceRiskProducts} üründe %5'ten fazla pahalısınız.`);
  if (f.criticalThreats) parts.push(`${f.criticalThreats} kritik tehdit var.`);
  if (f.topItems[0]) parts.push(`Öncelikli konu: ${f.topItems[0].title}.`);
  return parts.join(" ");
}

export async function saveDailySummary(storeId: string, text: string, facts: unknown, source: "ai" | "rules", model?: string) {
  const [r] = await db()
    .insert(analysisResults)
    .values({ storeId, type: "daily_summary", payload: { text, facts: facts as Record<string, unknown> }, source, model: model ?? null, dataAsOf: new Date() })
    .returning();
  return r;
}

export async function latestDailySummary(storeId: string) {
  const r = await db().select().from(analysisResults).where(and(eq(analysisResults.storeId, storeId), eq(analysisResults.type, "daily_summary"))).orderBy(desc(analysisResults.createdAt)).limit(1);
  return r[0] ?? null;
}
