/**
 * Ürün içerik ve SEO denetimi (kurallara dayalı; AI gerektirmez) ve yorum sınıflandırma.
 * Kurallar kaynağı belgelenmiştir: docs/AI_SYSTEM.md → "Kurala dayalı analizler".
 */
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db } from "../db";
import { competitorProducts, productMatches, reviews, storeProducts } from "../db/schema";
import { mean, round } from "../lib/stats";
import { fold, stripHtml, wordCount } from "../lib/text";

export type ContentIssue = { key: string; severity: "high" | "medium" | "low"; message: string };
export type ContentAudit = { score: number; issues: ContentIssue[]; metrics: { titleLength: number; metaLength: number; descriptionWords: number | null; imageCount: number } };

export function auditProductContent(p: Pick<typeof storeProducts.$inferSelect, "name" | "pageTitle" | "metaDescription" | "descriptionHtml" | "images" | "brandName">): ContentAudit {
  const issues: ContentIssue[] = [];
  const title = p.pageTitle || p.name || "";
  const meta = p.metaDescription || "";
  const words = p.descriptionHtml === null ? null : wordCount(p.descriptionHtml);
  const imgs = p.images?.length ?? 0;
  let score = 100;
  if (!p.pageTitle) {
    score -= 10;
    issues.push({ key: "no_page_title", severity: "medium", message: "SEO sayfa başlığı girilmemiş; ürün adı kullanılıyor." });
  }
  if (title.length < 30) {
    score -= 8;
    issues.push({ key: "short_title", severity: "low", message: `Başlık kısa (${title.length} karakter). 40–65 karakter önerilir.` });
  } else if (title.length > 70) {
    score -= 6;
    issues.push({ key: "long_title", severity: "low", message: `Başlık uzun (${title.length} karakter); arama sonuçlarında kesilebilir.` });
  }
  if (!meta) {
    score -= 15;
    issues.push({ key: "no_meta", severity: "high", message: "Meta açıklama yok." });
  } else if (meta.length < 70 || meta.length > 170) {
    score -= 6;
    issues.push({ key: "meta_length", severity: "low", message: `Meta açıklama ${meta.length} karakter; 120–160 önerilir.` });
  }
  if (words === null) {
    issues.push({ key: "desc_unknown", severity: "low", message: "Ürün açıklaması senkronda gelmedi; içerik analizi için açıklama okunmalı." });
  } else if (words < 50) {
    score -= 25;
    issues.push({ key: "thin_desc", severity: "high", message: `Açıklama çok kısa (${words} kelime).` });
  } else if (words < 150) {
    score -= 12;
    issues.push({ key: "short_desc", severity: "medium", message: `Açıklama kısa (${words} kelime). 150+ kelime, teknik özellikler ve kullanım alanları önerilir.` });
  }
  if (imgs === 0) {
    score -= 25;
    issues.push({ key: "no_images", severity: "high", message: "Ürün görseli yok." });
  } else if (imgs < 3) {
    score -= 8;
    issues.push({ key: "few_images", severity: "medium", message: `${imgs} görsel var; farklı açılardan en az 3–4 görsel önerilir.` });
  }
  if (p.images?.length && p.images.filter((i) => !i.alt).length === p.images.length) {
    score -= 4;
    issues.push({ key: "no_alt", severity: "low", message: "Görsellerde alternatif metin (alt) yok." });
  }
  if (p.brandName && !fold(title).includes(fold(p.brandName))) {
    score -= 4;
    issues.push({ key: "brand_missing", severity: "low", message: "Marka adı başlıkta geçmiyor." });
  }
  return { score: Math.max(0, score), issues, metrics: { titleLength: title.length, metaLength: meta.length, descriptionWords: words, imageCount: imgs } };
}

export async function storeContentOverview(storeId: string) {
  const rows = await db()
    .select({ id: storeProducts.id, name: storeProducts.name, pageTitle: storeProducts.pageTitle, metaDescription: storeProducts.metaDescription, descriptionHtml: storeProducts.descriptionHtml, images: storeProducts.images, brandName: storeProducts.brandName })
    .from(storeProducts)
    .where(and(eq(storeProducts.storeId, storeId), eq(storeProducts.status, "active")));
  const audits = rows.map((r) => ({ id: r.id, name: r.name, ...auditProductContent(r) }));
  const issueCounts: Record<string, number> = {};
  for (const a of audits) for (const i of a.issues) issueCounts[i.key] = (issueCounts[i.key] ?? 0) + 1;
  return {
    productCount: audits.length,
    avgScore: audits.length ? round(mean(audits.map((a) => a.score))!, 0) : null,
    issueCounts,
    worst: audits.sort((a, b) => a.score - b.score).slice(0, 50),
  };
}

/** Rakiple içerik karşılaştırması: eşleşmiş ürünlerde kelime sayısı ve görsel sayısı. */
export async function contentComparison(storeId: string) {
  const rows = await db()
    .select({ sp: storeProducts, cp: competitorProducts })
    .from(productMatches)
    .innerJoin(storeProducts, eq(storeProducts.id, productMatches.storeProductId))
    .innerJoin(competitorProducts, eq(competitorProducts.id, productMatches.competitorProductId))
    .where(and(eq(productMatches.storeId, storeId), ne(productMatches.status, "rejected"), sql`(${productMatches.status} = 'confirmed' or ${productMatches.confidence} >= 80)`));
  const items = rows.map((r) => ({
    productId: r.sp.id,
    name: r.sp.name,
    competitorTitle: r.cp.title,
    ownWords: r.sp.descriptionHtml ? wordCount(r.sp.descriptionHtml) : null,
    compWords: r.cp.description ? stripHtml(r.cp.description).split(" ").length : (r.cp.wordCount ?? null),
    ownImages: r.sp.images?.length ?? 0,
    compImages: r.cp.imageCount,
    ownTitleLen: (r.sp.pageTitle || r.sp.name).length,
    compTitleLen: (r.cp.metaTitle || r.cp.title || "").length,
    compHasMeta: Boolean(r.cp.metaDescription),
    ownHasMeta: Boolean(r.sp.metaDescription),
  }));
  const behind = items.filter((i) => (i.compWords ?? 0) > (i.ownWords ?? 0) * 1.5 || (i.compImages ?? 0) > i.ownImages + 1);
  return { compared: items.length, behindCount: behind.length, items: items.slice(0, 200) };
}

// ───────────────────────────── yorumlar

const TOPICS: { key: string; label: string; re: RegExp }[] = [
  { key: "shipping", label: "Kargo ve teslimat", re: /kargo|teslimat|geç geldi|gecikti|kurye|ulaşmadı|geç ulaştı/i },
  { key: "packaging", label: "Paketleme", re: /paket|kutu|ambalaj|ezik|hasarlı geldi/i },
  { key: "quality", label: "Ürün kalitesi", re: /kalite|bozuk|kırık|arızalı|çalışmıyor|dayanıksız|sağlam|kaliteli/i },
  { key: "price", label: "Fiyat / değer", re: /pahalı|ucuz|fiyat|fiyatına göre|değer/i },
  { key: "returns", label: "İade ve değişim", re: /iade|değişim|geri gönder/i },
  { key: "service", label: "Satış sonrası destek", re: /müşteri hizmet|destek|iletişim|cevap vermedi|ilgilenmedi|ilgili|garanti/i },
  { key: "fit", label: "Beklentiye uygunluk", re: /uymadı|farklı geldi|resimdeki gibi değil|açıklamadaki|beklediğim|eksik parça|eksik geldi/i },
  { key: "authenticity", label: "Orijinallik", re: /orijinal|sahte|taklit|çakma/i },
];
const NEG = /kötü|berbat|bozuk|arızalı|kırık|geç|iade|memnun değil|tavsiye etmem|sorun|eksik|hasarlı|sahte/i;
const POS = /harika|mükemmel|çok iyi|memnun|tavsiye ederim|hızlı|sağlam|kaliteli|teşekkür/i;

export function classifyReview(r: { rating: number | null; content: string | null; title?: string | null }) {
  const t = `${r.title ?? ""} ${r.content ?? ""}`;
  const topics = TOPICS.filter((x) => x.re.test(t)).map((x) => x.key);
  let sentiment: "positive" | "neutral" | "negative";
  if (r.rating !== null) sentiment = r.rating >= 4 ? "positive" : r.rating <= 2 ? "negative" : "neutral";
  else sentiment = NEG.test(t) && !POS.test(t) ? "negative" : POS.test(t) && !NEG.test(t) ? "positive" : "neutral";
  return { sentiment, topics };
}

export const TOPIC_LABELS = Object.fromEntries(TOPICS.map((t) => [t.key, t.label]));

/** Sınıflandırılmamış yorumları kural tabanlı sınıflandırır (AI analizi varsa onun sonucu korunur). */
export async function classifyPendingReviews(storeId: string) {
  const pending = await db().select().from(reviews).where(and(eq(reviews.storeId, storeId), isNull(reviews.sentiment))).limit(2000);
  for (const r of pending) {
    const c = classifyReview(r);
    await db().update(reviews).set({ sentiment: c.sentiment, topics: c.topics, analysisSource: "rules" }).where(eq(reviews.id, r.id));
  }
  return pending.length;
}

export async function reviewSummary(storeId: string) {
  const rows = await db()
    .select({ source: reviews.source, sentiment: reviews.sentiment, topics: reviews.topics, rating: reviews.rating, competitorProductId: reviews.competitorProductId })
    .from(reviews)
    .where(eq(reviews.storeId, storeId));
  const agg = (src: string) => {
    const list = rows.filter((r) => r.source === src);
    const topicNeg: Record<string, number> = {};
    const topicAll: Record<string, number> = {};
    for (const r of list)
      for (const t of r.topics) {
        topicAll[t] = (topicAll[t] ?? 0) + 1;
        if (r.sentiment === "negative") topicNeg[t] = (topicNeg[t] ?? 0) + 1;
      }
    const ratings = list.map((r) => r.rating).filter((x): x is number => x !== null);
    return {
      count: list.length,
      avgRating: ratings.length ? round(mean(ratings)!, 2) : null,
      positive: list.filter((r) => r.sentiment === "positive").length,
      negative: list.filter((r) => r.sentiment === "negative").length,
      neutral: list.filter((r) => r.sentiment === "neutral").length,
      topComplaints: Object.entries(topicNeg)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([k, n]) => ({ key: k, label: TOPIC_LABELS[k] ?? k, count: n })),
      topics: Object.entries(topicAll).map(([k, n]) => ({ key: k, label: TOPIC_LABELS[k] ?? k, count: n })),
    };
  };
  // Rakiplerin toplam puan bilgisi ürün sayfalarındaki aggregateRating'den
  const compRatings = await db()
    .select({ rating: competitorProducts.rating, count: competitorProducts.reviewCount })
    .from(competitorProducts)
    .where(and(eq(competitorProducts.storeId, storeId), sql`${competitorProducts.rating} is not null`));
  const weighted = compRatings.reduce((s, r) => s + (r.rating ?? 0) * (r.count ?? 1), 0);
  const total = compRatings.reduce((s, r) => s + (r.count ?? 1), 0);
  return { own: agg("own"), competitor: agg("competitor"), competitorAggregateRating: total ? round(weighted / total, 2) : null, competitorRatingCount: total };
}

// ───────────────────────────── eksik ürünler (ürün portföyü)

/** Rakiplerde olup mağazada olmayan ürünler: geçerli eşleşmesi olmayan, bilgisi okunmuş rakip ürünler. */
export async function missingProducts(storeId: string, limit = 100) {
  const rows = await db().execute(sql`
    select cp.id, cp.title, cp.brand, cp.price, cp.url, cp.in_stock, cp.rating, cp.review_count, c.name as competitor, c.id as competitor_id
    from competitor_products cp join competitors c on c.id = cp.competitor_id
    where cp.store_id = ${storeId} and cp.status = 'active' and cp.title is not null
      and not exists (select 1 from product_matches pm where pm.competitor_product_id = cp.id and pm.status <> 'rejected' and (pm.status = 'confirmed' or pm.confidence >= 60))
    order by cp.review_count desc nulls last, cp.first_seen_at desc
    limit ${limit * 3}`);
  const own = await db()
    .select({ brand: storeProducts.brandName, n: sql<number>`count(*)::int` })
    .from(storeProducts)
    .where(and(eq(storeProducts.storeId, storeId), ne(storeProducts.status, "deleted")))
    .groupBy(storeProducts.brandName);
  const ownBrands = new Map(own.filter((b) => b.brand).map((b) => [fold(b.brand), b.n]));
  type Row = { id: string; title: string; brand: string | null; price: number | null; url: string; in_stock: boolean | null; rating: number | null; review_count: number | null; competitor: string; competitor_id: string };
  const items = (rows.rows as Row[]).map((r) => {
    const fit = r.brand && ownBrands.has(fold(r.brand)) ? "high" : "low";
    return { ...r, price: r.price === null ? null : Number(r.price), fit, reason: fit === "high" ? `Mağazanızda ${r.brand} markasından ${ownBrands.get(fold(r.brand!))} ürün var` : "Markası mağazanızda yok" };
  });
  // Aynı ürün birden çok rakipte varsa (başlık benzer) üstte gösterilir
  const counts = new Map<string, number>();
  for (const i of items) {
    const k = fold(i.title).slice(0, 40);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const ranked = items
    .map((i) => ({ ...i, competitorCount: counts.get(fold(i.title).slice(0, 40)) ?? 1 }))
    .sort((a, b) => Number(b.fit === "high") - Number(a.fit === "high") || b.competitorCount - a.competitorCount || (b.review_count ?? 0) - (a.review_count ?? 0));
  return { total: ranked.length, highFit: ranked.filter((r) => r.fit === "high").length, items: ranked.slice(0, limit) };
}

export async function productsByIds(storeId: string, ids: string[]) {
  if (!ids.length) return [];
  return db().select().from(storeProducts).where(and(eq(storeProducts.storeId, storeId), inArray(storeProducts.id, ids)));
}
