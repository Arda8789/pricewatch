/**
 * Mağaza rekabet puanı (0-100). Altı bileşen; her biri veriye dayalı ve açıklamalıdır.
 * Verisi yetersiz bileşen 0 sayılmaz: `score: null` ve "veri yetersiz" olarak gösterilir, genel puan yalnızca
 * verisi olan bileşenlerin ağırlıklı ortalamasıdır. `coverage` hangi oranda veriyle hesaplandığını söyler.
 */
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db } from "../db";
import { campaigns, competitorProducts, scoreSnapshots, storeProducts } from "../db/schema";
import { mean, round } from "../lib/stats";
import { pricePositions } from "../pricing/analytics";
import { reviewSummary, storeContentOverview } from "./content";

export type ScoreComponent = {
  key: "price" | "assortment" | "content" | "customer" | "campaign" | "portfolio";
  label: string;
  weight: number;
  score: number | null;
  status: "ok" | "insufficient_data";
  explanation: string;
  drivers: string[];
};

const W = { price: 0.3, assortment: 0.15, content: 0.15, customer: 0.15, campaign: 0.1, portfolio: 0.15 };

export async function computeScore(storeId: string) {
  const comps: ScoreComponent[] = [];
  const insufficient = (key: ScoreComponent["key"], label: string, why: string): ScoreComponent => ({ key, label, weight: W[key], score: null, status: "insufficient_data", explanation: why, drivers: [] });

  // 1. Fiyat rekabeti
  const pp = await pricePositions(storeId, { limit: 100000 });
  if (pp.summary.compared >= 3) {
    const per = pp.items.filter((i) => i.position !== "unknown").map((i) => (i.position === "cheapest" ? 100 : i.position === "competitive" ? 85 : Math.max(0, 100 - (i.diffPct ?? 0) * 4)));
    const s = round(mean(per)!, 0);
    comps.push({
      key: "price",
      label: "Fiyat rekabeti",
      weight: W.price,
      score: s,
      status: "ok",
      explanation: `${pp.summary.compared} karşılaştırılabilir üründen ${pp.summary.cheapest} tanesinde en uygun, ${pp.summary.competitive} tanesinde rekabetçi, ${pp.summary.expensive} tanesinde pahalısınız.`,
      drivers: pp.items
        .filter((i) => i.position === "expensive")
        .slice(0, 3)
        .map((i) => `${i.name}: en düşük rakipten %${i.diffPct} pahalı`),
    });
  } else comps.push(insufficient("price", "Fiyat rekabeti", "Karşılaştırma için en az 3 eşleşmiş ürün gerekiyor. Rakip ekleyip eşleşmeleri onaylayın."));

  // 2. Ürün çeşitliliği: rakiplerin takip edilen ürünlerinden ne kadarını siz de satıyorsunuz
  const cov = await db().execute(sql`
    select count(*)::int as total,
      count(*) filter (where exists (select 1 from product_matches pm where pm.competitor_product_id = cp.id and pm.status <> 'rejected' and (pm.status='confirmed' or pm.confidence >= 60)))::int as matched
    from competitor_products cp where cp.store_id = ${storeId} and cp.status = 'active' and cp.title is not null`);
  const { total, matched } = cov.rows[0] as { total: number; matched: number };
  if (total >= 10) {
    const share = matched / total;
    comps.push({
      key: "assortment",
      label: "Ürün çeşitliliği",
      weight: W.assortment,
      score: round(Math.min(100, share * 110), 0),
      status: "ok",
      explanation: `Rakiplerde takip edilen ${total} üründen ${matched} tanesi (%${round(share * 100, 0)}) mağazanızda da var.`,
      drivers: total - matched > 0 ? [`${total - matched} rakip ürünü mağazanızda bulunmuyor`] : [],
    });
  } else comps.push(insufficient("assortment", "Ürün çeşitliliği", "Rakiplerde en az 10 ürün okunmalı."));

  // 3. SEO ve içerik
  const content = await storeContentOverview(storeId);
  if (content.productCount >= 1 && content.avgScore !== null) {
    const top = Object.entries(content.issueCounts).sort((a, b) => b[1] - a[1]).slice(0, 3);
    const labels: Record<string, string> = { no_meta: "meta açıklaması yok", thin_desc: "açıklaması çok kısa", short_desc: "açıklaması kısa", no_images: "görseli yok", few_images: "görseli az", no_page_title: "SEO başlığı yok", short_title: "başlığı kısa", long_title: "başlığı uzun", meta_length: "meta uzunluğu uygun değil", no_alt: "görsel alt metni yok", brand_missing: "başlıkta marka yok", desc_unknown: "açıklaması okunamadı" };
    comps.push({
      key: "content",
      label: "SEO ve içerik",
      weight: W.content,
      score: content.avgScore,
      status: "ok",
      explanation: `${content.productCount} aktif ürünün içerik puanı ortalaması ${content.avgScore}.`,
      drivers: top.map(([k, n]) => `${n} üründe ${labels[k] ?? k}`),
    });
  } else comps.push(insufficient("content", "SEO ve içerik", "Senkronize edilmiş aktif ürün yok."));

  // 4. Müşteri deneyimi
  const rv = await reviewSummary(storeId);
  if (rv.own.count >= 3 && rv.own.avgRating !== null) {
    const base = (rv.own.avgRating / 5) * 100;
    const rel = rv.competitorAggregateRating ? (rv.own.avgRating - rv.competitorAggregateRating) * 10 : 0;
    comps.push({
      key: "customer",
      label: "Müşteri deneyimi",
      weight: W.customer,
      score: round(Math.max(0, Math.min(100, base + rel)), 0),
      status: "ok",
      explanation: `Ortalama puanınız ${rv.own.avgRating}/5 (${rv.own.count} yorum)${rv.competitorAggregateRating ? `, rakiplerin ortalaması ${rv.competitorAggregateRating}/5` : ""}.`,
      drivers: rv.own.topComplaints.map((t) => `${t.count} olumsuz yorumda "${t.label}"`),
    });
  } else comps.push(insufficient("customer", "Müşteri deneyimi", "En az 3 mağaza yorumu gerekiyor (IdeaSoft'ta yorum okuma izni gerekir)."));

  // 5. Kampanya rekabeti: indirimdeki ürün oranınız ve rakiplerin aktif kampanyaları
  const ownDisc = await db()
    .select({ total: sql<number>`count(*)::int`, disc: sql<number>`count(*) filter (where ${storeProducts.salePrice} < ${storeProducts.price})::int` })
    .from(storeProducts)
    .where(and(eq(storeProducts.storeId, storeId), eq(storeProducts.status, "active")));
  const compDisc = await db()
    .select({ total: sql<number>`count(*)::int`, disc: sql<number>`count(*) filter (where ${competitorProducts.listPrice} > ${competitorProducts.price})::int` })
    .from(competitorProducts)
    .where(and(eq(competitorProducts.storeId, storeId), eq(competitorProducts.status, "active"), sql`${competitorProducts.price} is not null`));
  const activeCamps = await db().select({ n: sql<number>`count(*)::int` }).from(campaigns).where(and(eq(campaigns.storeId, storeId), eq(campaigns.active, true)));
  if (compDisc[0].total >= 5 && ownDisc[0].total > 0) {
    const ownShare = ownDisc[0].disc / ownDisc[0].total;
    const compShare = compDisc[0].disc / compDisc[0].total;
    const s = compShare === 0 ? 80 : Math.min(100, 50 + (ownShare - compShare) * 150);
    comps.push({
      key: "campaign",
      label: "Kampanya rekabeti",
      weight: W.campaign,
      score: round(Math.max(0, s), 0),
      status: "ok",
      explanation: `Ürünlerinizin %${round(ownShare * 100, 0)}'i indirimde; rakip ürünlerin %${round(compShare * 100, 0)}'i indirimde. Rakiplerde ${activeCamps[0].n} aktif kampanya var.`,
      drivers: [],
    });
  } else comps.push(insufficient("campaign", "Kampanya rekabeti", "Rakiplerde en az 5 ürün fiyatı okunmalı."));

  // 6. Ürün portföyü sağlığı: aktif ürünlerde stok ve görsel
  const port = await db()
    .select({
      active: sql<number>`count(*) filter (where ${storeProducts.status} = 'active')::int`,
      inStock: sql<number>`count(*) filter (where ${storeProducts.status} = 'active' and ${storeProducts.inStock} = true)::int`,
      known: sql<number>`count(*) filter (where ${storeProducts.status} = 'active' and ${storeProducts.inStock} is not null)::int`,
      noImage: sql<number>`count(*) filter (where ${storeProducts.status} = 'active' and jsonb_array_length(${storeProducts.images}) = 0)::int`,
    })
    .from(storeProducts)
    .where(and(eq(storeProducts.storeId, storeId), ne(storeProducts.status, "deleted")));
  const pr = port[0];
  if (pr.active > 0 && pr.known > 0) {
    const stockShare = pr.inStock / pr.known;
    const imgShare = 1 - pr.noImage / pr.active;
    comps.push({
      key: "portfolio",
      label: "Ürün portföyü",
      weight: W.portfolio,
      score: round((stockShare * 0.7 + imgShare * 0.3) * 100, 0),
      status: "ok",
      explanation: `Aktif ${pr.active} ürünün %${round(stockShare * 100, 0)}'i stokta.`,
      drivers: [pr.known - pr.inStock ? `${pr.known - pr.inStock} aktif ürün stokta yok` : "", pr.noImage ? `${pr.noImage} ürünün görseli yok` : ""].filter(Boolean),
    });
  } else comps.push(insufficient("portfolio", "Ürün portföyü", "Stok bilgisi olan aktif ürün yok."));

  const available = comps.filter((c) => c.score !== null);
  const wsum = available.reduce((s, c) => s + c.weight, 0);
  const overall = wsum ? round(available.reduce((s, c) => s + c.score! * c.weight, 0) / wsum, 0) : null;
  return { overall, coverage: round(wsum, 2), components: comps };
}

export async function saveScoreSnapshot(storeId: string) {
  const s = await computeScore(storeId);
  const prev = await db().select().from(scoreSnapshots).where(eq(scoreSnapshots.storeId, storeId)).orderBy(desc(scoreSnapshots.createdAt)).limit(1);
  await db().insert(scoreSnapshots).values({ storeId, overall: s.overall, coverage: s.coverage, components: { list: s.components } });
  const previous = prev[0] ?? null;
  const delta = previous && previous.overall !== null && s.overall !== null ? s.overall - previous.overall : null;
  // Bileşen bazında neden değişti
  const changes: string[] = [];
  if (previous) {
    const prevList = ((previous.components as { list?: ScoreComponent[] }).list ?? []) as ScoreComponent[];
    for (const c of s.components) {
      const p = prevList.find((x) => x.key === c.key);
      if (p?.score != null && c.score != null && Math.abs(c.score - p.score) >= 3) changes.push(`${c.label}: ${p.score} → ${c.score}`);
    }
  }
  return { ...s, delta, changes, previousAt: previous?.createdAt ?? null };
}

export async function scoreHistory(storeId: string, days = 90) {
  return db()
    .select({ overall: scoreSnapshots.overall, coverage: scoreSnapshots.coverage, components: scoreSnapshots.components, createdAt: scoreSnapshots.createdAt })
    .from(scoreSnapshots)
    .where(and(eq(scoreSnapshots.storeId, storeId), sql`${scoreSnapshots.createdAt} > now() - (${String(days)} || ' days')::interval`))
    .orderBy(scoreSnapshots.createdAt);
}
