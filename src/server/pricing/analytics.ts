/**
 * Fiyat istihbaratı.
 * Karşılaştırmalara yalnızca "geçerli" eşleşmeler girer: kullanıcı onaylı ya da güveni ≥ 80 olan ve reddedilmemiş eşleşmeler.
 * Onaylanmamış eşleşmeye dayanan sonuçlar arayüzde "doğrulanmamış eşleşme" olarak işaretlenir.
 */
import { and, desc, eq, gte, inArray, ne, or, sql } from "drizzle-orm";
import { db } from "../db";
import { competitorProducts, competitors, marketEvents, priceHistory, productMatches, storeProducts, stores, type StoreSettings } from "../db/schema";
import { THRESHOLDS } from "../matching/engine";
import { mean, median, pctDiff, round } from "../lib/stats";

export type CompetitorOffer = {
  competitorProductId: string;
  competitorId: string;
  competitorName: string;
  url: string;
  title: string | null;
  price: number;
  listPrice: number | null;
  inStock: boolean | null;
  confidence: number;
  confirmed: boolean;
  lastCheckedAt: Date | null;
  sellerName: string | null;
};

export type PricePosition = {
  productId: string;
  name: string;
  sku: string | null;
  imageUrl: string | null;
  category: string | null;
  brand: string | null;
  ownPrice: number | null;
  cost: number | null;
  marginPct: number | null;
  competitorCount: number;
  minPrice: number | null;
  maxPrice: number | null;
  avgPrice: number | null;
  medianPrice: number | null;
  diff: number | null; // kendi fiyat - en düşük rakip
  diffPct: number | null; // en düşüğe göre %
  diffToMedianPct: number | null;
  position: "cheapest" | "competitive" | "expensive" | "unknown";
  cheapestCompetitor: string | null;
  allConfirmed: boolean;
  lastUpdate: Date | null;
  offers: CompetitorOffer[];
};

const COMPETITIVE_BAND = 3; // en düşük fiyatın %3 üstüne kadar "rekabetçi"

export async function offersFor(storeId: string, productIds?: string[]): Promise<Map<string, CompetitorOffer[]>> {
  const rows = await db()
    .select({ m: productMatches, cp: competitorProducts, c: { id: competitors.id, name: competitors.name, trackingEnabled: competitors.trackingEnabled } })
    .from(productMatches)
    .innerJoin(competitorProducts, eq(competitorProducts.id, productMatches.competitorProductId))
    .innerJoin(competitors, eq(competitors.id, competitorProducts.competitorId))
    .where(
      and(
        eq(productMatches.storeId, storeId),
        ne(productMatches.status, "rejected"),
        or(eq(productMatches.status, "confirmed"), gte(productMatches.confidence, THRESHOLDS.analyticsMin)),
        eq(competitorProducts.status, "active"),
        ...(productIds?.length ? [inArray(productMatches.storeProductId, productIds)] : []),
      ),
    );
  const out = new Map<string, CompetitorOffer[]>();
  for (const r of rows) {
    if (r.cp.price === null || !r.c.trackingEnabled) continue;
    const list = out.get(r.m.storeProductId) ?? [];
    list.push({
      competitorProductId: r.cp.id,
      competitorId: r.c.id,
      competitorName: r.c.name,
      url: r.cp.url,
      title: r.cp.title,
      price: r.cp.price,
      listPrice: r.cp.listPrice,
      inStock: r.cp.inStock,
      confidence: r.m.confidence,
      confirmed: r.m.status === "confirmed",
      lastCheckedAt: r.cp.lastCheckedAt,
      sellerName: r.cp.sellerName,
    });
    out.set(r.m.storeProductId, list);
  }
  return out;
}

export function computePosition(p: typeof storeProducts.$inferSelect, offers: CompetitorOffer[]): PricePosition {
  // Stokta olmayan rakip teklifler rekabet fiyatına katılmaz (stok bilgisi bilinmiyorsa katılır)
  const live = offers.filter((o) => o.inStock !== false);
  const prices = live.map((o) => o.price);
  const min = prices.length ? Math.min(...prices) : null;
  const own = p.salePrice;
  const diffPct = own !== null && min !== null ? pctDiff(own, min) : null;
  const med = median(prices);
  let position: PricePosition["position"] = "unknown";
  if (own !== null && min !== null && diffPct !== null) position = own <= min ? "cheapest" : diffPct <= COMPETITIVE_BAND ? "competitive" : "expensive";
  const cheapest = min !== null ? live.find((o) => o.price === min) : undefined;
  return {
    productId: p.id,
    name: p.name,
    sku: p.sku,
    imageUrl: p.images?.[0]?.thumbUrl || p.images?.[0]?.url || null,
    category: p.primaryCategoryName,
    brand: p.brandName,
    ownPrice: own,
    cost: p.buyingPrice,
    marginPct: own && p.buyingPrice ? round(((own - p.buyingPrice) / own) * 100, 1) : null,
    competitorCount: new Set(live.map((o) => o.competitorId)).size,
    minPrice: min,
    maxPrice: prices.length ? Math.max(...prices) : null,
    avgPrice: prices.length ? round(mean(prices)!, 2) : null,
    medianPrice: med !== null ? round(med, 2) : null,
    diff: own !== null && min !== null ? round(own - min, 2) : null,
    diffPct: diffPct !== null ? round(diffPct, 1) : null,
    diffToMedianPct: own !== null && med ? round(pctDiff(own, med)!, 1) : null,
    position,
    cheapestCompetitor: cheapest?.competitorName ?? null,
    allConfirmed: offers.every((o) => o.confirmed),
    lastUpdate: offers.reduce<Date | null>((d, o) => (o.lastCheckedAt && (!d || o.lastCheckedAt > d) ? o.lastCheckedAt : d), null),
    offers: offers.sort((a, b) => a.price - b.price),
  };
}

export async function pricePositions(storeId: string, opts: { position?: string; q?: string; limit?: number; offset?: number } = {}) {
  const offers = await offersFor(storeId);
  const ids = [...offers.keys()];
  if (!ids.length) return { items: [] as PricePosition[], total: 0, summary: summarize([]) };
  const prods = await db().select().from(storeProducts).where(and(eq(storeProducts.storeId, storeId), inArray(storeProducts.id, ids), ne(storeProducts.status, "deleted")));
  let all = prods.map((p) => computePosition(p, offers.get(p.id) ?? []));
  const summary = summarize(all);
  if (opts.position) all = all.filter((x) => x.position === opts.position);
  if (opts.q) {
    const q = opts.q.toLocaleLowerCase("tr");
    all = all.filter((x) => x.name.toLocaleLowerCase("tr").includes(q) || (x.sku ?? "").toLowerCase().includes(q));
  }
  all.sort((a, b) => (b.diffPct ?? -999) - (a.diffPct ?? -999));
  const offset = opts.offset ?? 0;
  return { items: all.slice(offset, offset + (opts.limit ?? 50)), total: all.length, summary };
}

export function summarize(list: PricePosition[]) {
  const known = list.filter((x) => x.position !== "unknown");
  const count = (p: string) => known.filter((x) => x.position === p).length;
  const gaps = known.map((x) => x.diffPct!).filter((x) => x !== null);
  return {
    compared: known.length,
    cheapest: count("cheapest"),
    competitive: count("competitive"),
    expensive: count("expensive"),
    avgGapPct: gaps.length ? round(mean(gaps)!, 1) : null,
    medianGapPct: gaps.length ? round(median(gaps)!, 1) : null,
    // Fiyat rekabet endeksi: en ucuz ya da rekabetçi olan ürünlerin oranı
    competitivenessPct: known.length ? round(((count("cheapest") + count("competitive")) / known.length) * 100, 0) : null,
  };
}

const RANGES: Record<string, number> = { "24h": 1, "7d": 7, "30d": 30, "90d": 90, "365d": 365 };

export async function priceHistorySeries(storeId: string, storeProductId: string, range: string, from?: Date, to?: Date) {
  const start = from ?? new Date(Date.now() - (RANGES[range] ?? 30) * 86400_000);
  const end = to ?? new Date();
  const offers = (await offersFor(storeId, [storeProductId])).get(storeProductId) ?? [];
  const cpIds = offers.map((o) => o.competitorProductId);
  const rows = await db()
    .select()
    .from(priceHistory)
    .where(
      and(
        eq(priceHistory.storeId, storeId),
        or(eq(priceHistory.storeProductId, storeProductId), cpIds.length ? inArray(priceHistory.competitorProductId, cpIds) : sql`false`),
        sql`${priceHistory.recordedAt} <= ${end}`,
      ),
    )
    .orderBy(priceHistory.recordedAt);
  // Aralığın başındaki değeri bilmek için aralıktan önceki son kayıt da başlangıç noktası olarak alınır
  type Pt = { t: string; price: number | null };
  const series: { key: string; label: string; kind: "own" | "competitor"; points: Pt[] }[] = [{ key: "own", label: "Mağazanız", kind: "own", points: [] }];
  for (const o of offers) series.push({ key: o.competitorProductId, label: o.competitorName, kind: "competitor", points: [] });
  const lastBefore = new Map<string, number | null>();
  for (const r of rows) {
    const key = r.storeProductId ? "own" : r.competitorProductId!;
    const s = series.find((x) => x.key === key);
    if (!s) continue;
    if (r.recordedAt < start) {
      lastBefore.set(key, r.price);
      continue;
    }
    s.points.push({ t: r.recordedAt.toISOString(), price: r.price });
  }
  for (const s of series) {
    if (lastBefore.has(s.key)) s.points.unshift({ t: start.toISOString(), price: lastBefore.get(s.key)! });
  }
  return { from: start, to: end, series: series.filter((s) => s.points.length) };
}

export type PriceRecommendation = {
  action: "raise" | "lower" | "hold" | "review";
  suggestedPrice: number | null;
  currentPrice: number | null;
  floorPrice: number | null;
  expectedMarginPct: number | null;
  confidence: number;
  rationale: string[];
  assumptions: string[];
  dataAsOf: Date | null;
};

/** Kurallara dayalı fiyat önerisi: her zaman en ucuz olmayı değil, kârlılık-rekabet dengesini hedefler. */
export async function recommendPrice(storeId: string, storeProductId: string): Promise<PriceRecommendation | null> {
  const p = await db().query.storeProducts.findFirst({ where: and(eq(storeProducts.storeId, storeId), eq(storeProducts.id, storeProductId)) });
  if (!p) return null;
  const store = await db().query.stores.findFirst({ where: eq(stores.id, storeId) });
  const settings: StoreSettings = store?.settings ?? {};
  const strategy = settings.pricingStrategy ?? "balanced";
  const minMargin = settings.minMarginPct ?? 10;
  const targetMargin = settings.targetMarginPct ?? null;
  const offers = (await offersFor(storeId, [p.id])).get(p.id) ?? [];
  const pos = computePosition(p, offers);
  const rationale: string[] = [];
  const assumptions: string[] = [];
  const cur = p.salePrice;
  if (cur === null) return { action: "review", suggestedPrice: null, currentPrice: null, floorPrice: null, expectedMarginPct: null, confidence: 0, rationale: ["Ürün fiyatı bilinmiyor."], assumptions, dataAsOf: pos.lastUpdate };
  if (!pos.competitorCount || pos.minPrice === null) {
    return { action: "hold", suggestedPrice: cur, currentPrice: cur, floorPrice: null, expectedMarginPct: pos.marginPct, confidence: 30, rationale: ["Bu ürün için geçerli rakip fiyatı yok; değişiklik önerilmiyor."], assumptions, dataAsOf: null };
  }
  const floor = p.buyingPrice ? round(p.buyingPrice / (1 - minMargin / 100), 2) : null;
  if (!p.buyingPrice) assumptions.push("Ürün maliyeti (alış fiyatı) IdeaSoft'ta girilmemiş; kâr marjı hesaplanamadı, taban fiyat uygulanmadı.");
  else assumptions.push(`Taban fiyat, maliyet üzerine en az %${minMargin} marj bırakacak şekilde hesaplandı (KDV ayrımı yapılmadı).`);
  const recent = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(marketEvents)
    .where(and(eq(marketEvents.storeId, storeId), inArray(marketEvents.competitorProductId, offers.map((o) => o.competitorProductId)), inArray(marketEvents.type, ["price_drop", "price_increase"]), sql`${marketEvents.occurredAt} > now() - interval '30 days'`));
  const volatility = recent[0]?.n ?? 0;
  if (volatility >= 4) rationale.push(`Rakipler son 30 günde bu üründe ${volatility} kez fiyat değiştirdi; fiyat oynak.`);
  const outOfStock = offers.filter((o) => o.inStock === false).length;
  if (outOfStock) rationale.push(`${outOfStock} rakip teklif stokta yok; rekabet fiyatına katılmadı.`);

  let target: number;
  if (strategy === "competitive") target = pos.minPrice - Math.max(1, pos.minPrice * 0.005);
  else if (strategy === "profit") target = Math.max(pos.minPrice * 1.03, pos.medianPrice ?? pos.minPrice);
  else target = pos.minPrice * 1.01;
  if (targetMargin && p.buyingPrice) {
    const marginTarget = p.buyingPrice / (1 - targetMargin / 100);
    if (marginTarget > target && strategy !== "competitive") {
      rationale.push(`Hedef marj (%${targetMargin}) için gereken fiyat ${round(marginTarget)} TL.`);
      target = Math.min(Math.max(target, marginTarget), pos.medianPrice ?? marginTarget);
    }
  }
  target = round(target, 2);
  let action: PriceRecommendation["action"] = "hold";
  let suggested = cur;
  if (pos.position === "cheapest" && pos.minPrice > cur * 1.03) {
    suggested = round(Math.min(pos.minPrice * 0.99, Math.max(target, cur)), 2);
    action = suggested > cur ? "raise" : "hold";
    rationale.push(`En düşük rakip fiyatı (${pos.minPrice} TL, ${pos.cheapestCompetitor}) sizin fiyatınızdan %${round(pctDiff(pos.minPrice, cur)!, 1)} yüksek. Fiyatı artırsanız da en uygun satıcı olarak kalırsınız.`);
  } else if (pos.position === "expensive") {
    const desired = strategy === "profit" ? Math.max(target, pos.minPrice * 1.03) : target;
    if (floor && desired < floor) {
      suggested = floor > cur ? cur : floor;
      action = floor < cur ? "lower" : "review";
      rationale.push(`Rakip fiyatına inmek, en az %${minMargin} marj kuralını bozuyor. ${action === "lower" ? `En çok taban fiyata (${floor} TL) inilebilir.` : "Fiyat yerine kargo, garanti, içerik gibi farklılaştırma önerilir."}`);
    } else {
      suggested = round(desired, 2);
      action = suggested < cur ? "lower" : "hold";
      rationale.push(`En düşük rakip fiyatından %${pos.diffPct} pahalısınız (${pos.cheapestCompetitor}: ${pos.minPrice} TL).`);
    }
    if (strategy === "profit") rationale.push("Kârlılık öncelikli stratejiniz nedeniyle en ucuz fiyat hedeflenmedi.");
  } else {
    rationale.push(pos.position === "competitive" ? `Fiyatınız en düşük rakibe %${pos.diffPct} yakın; rekabetçi.` : "Fiyatınız en düşük seviyede.");
  }
  const expectedMargin = p.buyingPrice && suggested ? round(((suggested - p.buyingPrice) / suggested) * 100, 1) : null;
  let confidence = 50 + Math.min(30, pos.competitorCount * 10) + (pos.allConfirmed ? 15 : 0) - (volatility >= 4 ? 10 : 0);
  if (!pos.allConfirmed) assumptions.push("Bazı rakip eşleşmeleri henüz onaylanmadı.");
  confidence = Math.max(10, Math.min(95, confidence));
  return { action, suggestedPrice: suggested, currentPrice: cur, floorPrice: floor, expectedMarginPct: expectedMargin, confidence, rationale, assumptions, dataAsOf: pos.lastUpdate };
}

export async function recentPriceEvents(storeId: string, limit = 50) {
  return db()
    .select({ e: marketEvents, c: { name: competitors.name }, cp: { title: competitorProducts.title, url: competitorProducts.url } })
    .from(marketEvents)
    .leftJoin(competitors, eq(competitors.id, marketEvents.competitorId))
    .leftJoin(competitorProducts, eq(competitorProducts.id, marketEvents.competitorProductId))
    .where(eq(marketEvents.storeId, storeId))
    .orderBy(desc(marketEvents.occurredAt))
    .limit(limit);
}
